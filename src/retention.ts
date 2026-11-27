import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { createNotificationMaintenance } from './modules/notification/index.js';
import { createOtpMaintenance } from './modules/otp/index.js';
import { createUsageMaintenance } from './modules/usage/index.js';
import { loadConfig } from './platform/config.js';
import { createDatabase } from './platform/db.js';
import { createLogger } from './platform/logger.js';

// Local convenience only; scheduled jobs receive configuration from the
// orchestrator and have no .env inside the image.
if (existsSync('.env')) {
  loadEnvFile('.env');
}

/** Safety stop; a backlog larger than this keeps draining on the next run. */
const MAX_BATCHES = 1_000;

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

async function drain(
  label: string,
  purge: (cutoff: Date, limit: number) => Promise<number>,
  cutoff: Date,
  limit: number,
  log: (fields: Record<string, unknown>, message: string) => void,
): Promise<number> {
  let total = 0;
  let exhausted = false;

  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const deleted = await purge(cutoff, limit);
    total += deleted;

    if (deleted < limit) {
      break;
    }

    exhausted = batch === MAX_BATCHES - 1;
  }

  log({ table: label, deleted: total, cutoff: cutoff.toISOString(), exhausted }, 'retention pass');

  return total;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = createDatabase(config, logger);
  const now = new Date();

  const usage = createUsageMaintenance(database.db);
  const notification = createNotificationMaintenance(database.db);
  const otp = createOtpMaintenance(database.db);
  const batch = config.RETENTION_BATCH_SIZE;

  try {
    const summary = {
      usage: await drain(
        'usage.events',
        (cutoff, limit) => usage.purgeBefore(cutoff, limit),
        daysAgo(now, config.RETENTION_USAGE_DAYS),
        batch,
        (fields, message) => logger.info(fields, message),
      ),
      deliveries: await drain(
        'notification.email_deliveries',
        (cutoff, limit) => notification.purgeBefore(cutoff, limit),
        daysAgo(now, config.RETENTION_DELIVERIES_DAYS),
        batch,
        (fields, message) => logger.info(fields, message),
      ),
      verifications: await drain(
        'otp.verifications',
        (cutoff, limit) => otp.purgeBefore(cutoff, limit),
        daysAgo(now, config.RETENTION_VERIFICATIONS_DAYS),
        batch,
        (fields, message) => logger.info(fields, message),
      ),
      idempotency: await drain(
        'otp.idempotency_keys',
        (cutoff, limit) => otp.purgeExpiredIdempotency(cutoff, limit),
        now,
        batch,
        (fields, message) => logger.info(fields, message),
      ),
    };

    logger.info({ summary }, 'retention complete');
  } finally {
    await database.pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('retention failed', error);
  process.exit(1);
});
