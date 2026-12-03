import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { createNotificationMaintenance } from '../modules/notification/index.js';
import { createOtpMaintenance } from '../modules/otp/index.js';
import { createUsageMaintenance } from '../modules/usage/index.js';

/** Safety stop; a backlog larger than this keeps draining on the next run. */
const MAX_BATCHES = 1_000;

export interface RetentionTarget {
  purgeBefore(cutoff: Date, limit: number): Promise<number>;
}

export interface RetentionTargets {
  usage: RetentionTarget;
  deliveries: RetentionTarget;
  verifications: RetentionTarget;
  idempotency: RetentionTarget;
}

export interface RetentionLogger {
  info(fields: Record<string, unknown>, message: string): void;
}

export interface RunRetentionOptions {
  targets: RetentionTargets;
  logger: RetentionLogger;
  usageDays: number;
  deliveriesDays: number;
  verificationsDays: number;
  batchSize: number;
  now?: Date;
}

export interface RetentionSummary {
  usage: number;
  deliveries: number;
  verifications: number;
  idempotency: number;
}

/**
 * The maintenance surfaces are owned by their modules. This adapter keeps the
 * purge logic below free of module imports, so it can be tested with fakes.
 */
export function createRetentionTargets(db: NodePgDatabase): RetentionTargets {
  const usage = createUsageMaintenance(db);
  const notification = createNotificationMaintenance(db);
  const otp = createOtpMaintenance(db);

  return {
    usage: { purgeBefore: (cutoff, limit) => usage.purgeBefore(cutoff, limit) },
    deliveries: { purgeBefore: (cutoff, limit) => notification.purgeBefore(cutoff, limit) },
    verifications: { purgeBefore: (cutoff, limit) => otp.purgeBefore(cutoff, limit) },
    idempotency: { purgeBefore: (cutoff, limit) => otp.purgeExpiredIdempotency(cutoff, limit) },
  };
}

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

async function drain(
  label: string,
  target: RetentionTarget,
  cutoff: Date,
  limit: number,
  log: (fields: Record<string, unknown>, message: string) => void,
): Promise<number> {
  let total = 0;
  let exhausted = false;

  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const deleted = await target.purgeBefore(cutoff, limit);
    total += deleted;

    if (deleted < limit) {
      break;
    }

    exhausted = batch === MAX_BATCHES - 1;
  }

  log({ table: label, deleted: total, cutoff: cutoff.toISOString(), exhausted }, 'retention pass');

  return total;
}

/**
 * Deletes rows past their retention window in batches. Safe to call from the
 * worker on a timer and from the one-shot `retention` job.
 */
export async function runRetention(options: RunRetentionOptions): Promise<RetentionSummary> {
  const now = options.now ?? new Date();
  const batch = options.batchSize;
  const log = (fields: Record<string, unknown>, message: string): void =>
    options.logger.info(fields, message);

  return {
    usage: await drain(
      'usage.events',
      options.targets.usage,
      daysAgo(now, options.usageDays),
      batch,
      log,
    ),
    deliveries: await drain(
      'notification.email_deliveries',
      options.targets.deliveries,
      daysAgo(now, options.deliveriesDays),
      batch,
      log,
    ),
    verifications: await drain(
      'otp.verifications',
      options.targets.verifications,
      daysAgo(now, options.verificationsDays),
      batch,
      log,
    ),
    idempotency: await drain('otp.idempotency_keys', options.targets.idempotency, now, batch, log),
  };
}
