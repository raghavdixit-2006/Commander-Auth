import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { loadConfig } from './platform/config.js';
import { createDatabase } from './platform/db.js';
import { createLogger } from './platform/logger.js';
import { createRetentionTargets, runRetention } from './platform/retention.js';

// Local convenience only; scheduled jobs receive configuration from the
// orchestrator and have no .env inside the image.
if (existsSync('.env')) {
  loadEnvFile('.env');
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = createDatabase(config, logger);

  try {
    const summary = await runRetention({
      targets: createRetentionTargets(database.db),
      logger,
      usageDays: config.RETENTION_USAGE_DAYS,
      deliveriesDays: config.RETENTION_DELIVERIES_DAYS,
      verificationsDays: config.RETENTION_VERIFICATIONS_DAYS,
      batchSize: config.RETENTION_BATCH_SIZE,
    });

    logger.info({ summary }, 'retention complete');
  } finally {
    await database.pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('retention failed', error);
  process.exit(1);
});
