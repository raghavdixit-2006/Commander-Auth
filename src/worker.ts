import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import { loadEnvFile } from 'node:process';
import { createClientsModule } from './modules/clients/index.js';
import { createNotificationModule } from './modules/notification/index.js';
import { createOtpModule } from './modules/otp/index.js';
import { createUsageModule } from './modules/usage/index.js';
import { loadConfig } from './platform/config.js';
import { createDatabase } from './platform/db.js';
import { createLogger } from './platform/logger.js';
import { createWorkerMetrics, METRICS_PATH, startMetricsServer } from './platform/metrics.js';
import { WORKER_HEARTBEAT_KEY } from './platform/ops.js';
import { createRedis } from './platform/redis.js';
import { createRetentionTargets, runRetention } from './platform/retention.js';

// Same local-development convenience as the API entry point.
if (existsSync('.env')) {
  loadEnvFile('.env');
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const metrics = config.METRICS_ENABLED ? createWorkerMetrics() : null;
  const database = createDatabase(config, logger);
  const redis = createRedis(config, logger);
  let metricsServer: Server | undefined;
  let retentionTimer: NodeJS.Timeout | undefined;
  let retentionInterval: NodeJS.Timeout | undefined;
  let retentionTask: Promise<void> | null = null;

  const clients = createClientsModule(database.db);
  const usage = createUsageModule({ db: database.db });
  const retentionTargets = createRetentionTargets(database.db);

  const otp = createOtpModule({
    db: database.db,
    redis,
    hmacSecret: config.OTP_HMAC_SECRET,
    hmacSecretVersion: config.OTP_HMAC_SECRET_VERSION,
    encryptionKey: config.OTP_ENCRYPTION_KEY,
    limits: {
      ttlSeconds: config.OTP_TTL_SECONDS,
      maxAttempts: config.OTP_MAX_ATTEMPTS,
      resendCooldownSeconds: config.OTP_RESEND_COOLDOWN_SECONDS,
      maxResends: config.OTP_MAX_RESENDS,
      clientPerMinute: config.OTP_RATE_LIMIT_CLIENT_PER_MINUTE,
      emailPerHour: config.OTP_RATE_LIMIT_EMAIL_PER_HOUR,
      ipPerMinute: config.OTP_RATE_LIMIT_IP_PER_MINUTE,
      idempotencyTtlSeconds: config.IDEMPOTENCY_TTL_SECONDS,
    },
    outbox: {
      maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
      leaseSeconds: config.OUTBOX_LEASE_SECONDS,
    },
    recordUsage: (event) => usage.service.record(event),
    onError: (error, context) => logger.error({ err: error, context }, 'otp side effect failed'),
  });

  const notification = createNotificationModule({
    db: database.db,
    handoff: otp.handoff,
    providerConfig: {
      provider: config.EMAIL_PROVIDER,
      fromEmail: config.EMAIL_FROM,
      fromName: config.EMAIL_FROM_NAME,
      mailpitApiUrl: config.MAILPIT_API_URL,
      ...(config.RESEND_API_KEY !== undefined ? { resendApiKey: config.RESEND_API_KEY } : {}),
      ...(config.BREVO_API_KEY !== undefined ? { brevoApiKey: config.BREVO_API_KEY } : {}),
    },
    limits: {
      batchSize: config.WORKER_BATCH_SIZE,
      maxAttempts: config.EMAIL_MAX_ATTEMPTS,
      retryBaseSeconds: config.EMAIL_RETRY_BASE_SECONDS,
      retryMaxSeconds: config.EMAIL_RETRY_MAX_SECONDS,
      leaseSeconds: config.EMAIL_LEASE_SECONDS,
      pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
    },
    defaultBrandName: config.EMAIL_FROM_NAME,
    recordUsage: (event) => usage.service.record(event),
    ...(metrics !== null
      ? {
          onDeliveryAttempt: (outcome, provider) =>
            metrics.emailDeliveries.inc({ outcome, provider }),
        }
      : {}),
    getBranding: async (clientId) => {
      const client = await clients.service.findClientById(clientId);

      if (!client) {
        return null;
      }

      return {
        name: client.displayName ?? client.companyName,
        logoUrl: client.logoUrl,
        brandColor: client.brandColor,
      };
    },
    logger,
    onError: (error, context) => logger.error({ err: error, context }, 'notification error'),
  });

  if (metrics) {
    try {
      metricsServer = await startMetricsServer({
        registry: metrics.registry,
        port: config.WORKER_METRICS_PORT,
        host: config.HOST,
        ...(config.METRICS_TOKEN !== undefined ? { token: config.METRICS_TOKEN } : {}),
        logger,
      });
      logger.info(
        { port: config.WORKER_METRICS_PORT, path: METRICS_PATH },
        'worker metrics server started',
      );
    } catch (error) {
      // Metrics are optional; the delivery loop matters more than the scrape
      // endpoint. A taken port is logged, not fatal.
      logger.error(
        { err: error, port: config.WORKER_METRICS_PORT },
        'worker metrics server failed to start',
      );
    }
  }

  logger.info(
    {
      provider: config.EMAIL_PROVIDER,
      pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
      batchSize: config.WORKER_BATCH_SIZE,
    },
    'delivery worker started',
  );

  notification.worker.start();

  // Retention runs here so a small deployment does not need a separate cron
  // service. Set RETENTION_ENABLED=false when an external scheduler runs the
  // one-shot `node dist/retention.js` job instead.
  const runRetentionPass = (): void => {
    if (retentionTask !== null) {
      logger.warn('retention pass still running; skipping this tick');
      return;
    }

    retentionTask = runRetention({
      targets: retentionTargets,
      logger,
      usageDays: config.RETENTION_USAGE_DAYS,
      deliveriesDays: config.RETENTION_DELIVERIES_DAYS,
      verificationsDays: config.RETENTION_VERIFICATIONS_DAYS,
      batchSize: config.RETENTION_BATCH_SIZE,
    })
      .then((summary) => {
        logger.info({ summary }, 'scheduled retention complete');
      })
      .catch((error: unknown) => {
        logger.error({ err: error }, 'scheduled retention failed');
      })
      .finally(() => {
        retentionTask = null;
      });
  };

  if (config.RETENTION_ENABLED) {
    const intervalMs = config.RETENTION_INTERVAL_HOURS * 60 * 60 * 1000;
    const initialDelayMs = config.RETENTION_INITIAL_DELAY_SECONDS * 1000;

    retentionTimer = setTimeout(() => {
      runRetentionPass();
      retentionInterval = setInterval(runRetentionPass, intervalMs);
    }, initialDelayMs);
    retentionTimer.unref();

    logger.info(
      {
        intervalHours: config.RETENTION_INTERVAL_HOURS,
        initialDelaySeconds: config.RETENTION_INITIAL_DELAY_SECONDS,
      },
      'scheduled retention enabled',
    );
  }

  // Liveness for the ops check. The TTL is three intervals, so a crashed or
  // wedged worker disappears instead of leaving a stale key behind.
  const heartbeatIntervalMs = config.WORKER_HEARTBEAT_SECONDS * 1000;
  const heartbeat = (): void => {
    void redis
      .set(WORKER_HEARTBEAT_KEY, new Date().toISOString(), 'PX', heartbeatIntervalMs * 3)
      .then(() => {
        metrics?.workerHeartbeat.set(Date.now() / 1000);
      })
      .catch((error: unknown) => logger.error({ err: error }, 'worker heartbeat failed'));
  };
  // The first command may race the initial connection (offline queue is off).
  // Beat immediately only if already connected; otherwise let `ready` do it.
  if (redis.status === 'ready') {
    heartbeat();
  } else {
    redis.once('ready', heartbeat);
  }
  const heartbeatTimer = setInterval(heartbeat, heartbeatIntervalMs);

  let shuttingDown = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'delivery worker shutting down');

    try {
      notification.worker.stop();
      if (retentionTimer !== undefined) {
        clearTimeout(retentionTimer);
      }
      if (retentionInterval !== undefined) {
        clearInterval(retentionInterval);
      }
      if (retentionTask !== null) {
        await retentionTask;
      }
      clearInterval(heartbeatTimer);
      metricsServer?.close();
      await database.pool.end();
      redis.disconnect();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'error during shutdown');
      process.exit(1);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

await main();
