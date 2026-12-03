import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { createNotificationMaintenance } from './modules/notification/index.js';
import { createOtpMaintenance } from './modules/otp/index.js';
import { loadConfig } from './platform/config.js';
import { createDatabase } from './platform/db.js';
import { createLogger } from './platform/logger.js';
import { ageSeconds, evaluateOps, type OpsSnapshot, WORKER_HEARTBEAT_KEY } from './platform/ops.js';
import { createRedis } from './platform/redis.js';

// Local convenience only; the scheduled check receives configuration from the
// orchestrator and has no .env inside the image.
if (existsSync('.env')) {
  loadEnvFile('.env');
}

/**
 * `createRedis` disables the offline queue so OTP requests fail closed. That
 * means the first command must wait for the connection instead of being
 * buffered. The worker tolerates this by retrying on its interval; this
 * one-shot job would simply exit, so wait explicitly.
 */
async function waitForRedis(redis: ReturnType<typeof createRedis>): Promise<void> {
  if (redis.status === 'ready') {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      redis.off('ready', onReady);
      redis.off('error', onError);
    };
    const onReady = (): void => {
      cleanup();
      resolve();
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };

    redis.once('ready', onReady);
    redis.once('error', onError);
  });
}

function heartbeatAge(value: string | null, now: Date): number | null {
  if (!value) {
    return null;
  }

  const timestamp = Date.parse(value);

  if (Number.isNaN(timestamp)) {
    return null;
  }

  return Math.max(0, Math.floor((now.getTime() - timestamp) / 1000));
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = createDatabase(config, logger);
  const redis = createRedis(config, logger);

  try {
    await waitForRedis(redis);

    const now = new Date();
    const [heartbeat, outbox, deliveries] = await Promise.all([
      redis.get(WORKER_HEARTBEAT_KEY),
      createOtpMaintenance(database.db).backlog(),
      createNotificationMaintenance(database.db).backlog(),
    ]);

    const snapshot: OpsSnapshot = {
      heartbeatAgeSeconds: heartbeatAge(heartbeat, now),
      outbox: {
        pending: outbox.pending,
        claimed: outbox.claimed,
        dead: outbox.dead,
        oldestPendingAgeSeconds: ageSeconds(outbox.oldestPendingAt, now),
      },
      deliveries: {
        pending: deliveries.pending,
        sending: deliveries.sending,
        dead: deliveries.dead,
        oldestPendingAgeSeconds: ageSeconds(deliveries.oldestPendingAt, now),
      },
    };

    const verdict = evaluateOps(snapshot, {
      heartbeatStaleSeconds: config.OPS_HEARTBEAT_STALE_SECONDS,
      backlogWarnSeconds: config.OPS_BACKLOG_WARN_SECONDS,
    });

    console.log(JSON.stringify({ timestamp: now.toISOString(), ...snapshot, ...verdict }, null, 2));

    if (!verdict.ok) {
      process.exitCode = 1;
    }
  } finally {
    redis.disconnect();
    await database.pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('ops check failed', error);
  process.exit(1);
});
