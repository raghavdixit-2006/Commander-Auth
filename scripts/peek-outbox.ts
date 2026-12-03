import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { createOtpModule } from '../src/modules/otp/index.js';
import { loadConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/db.js';
import { createLogger } from '../src/platform/logger.js';
import { createRedis } from '../src/platform/redis.js';

/**
 * Local operator helper for the window between Phase 4 (outbox written) and
 * Phase 5 (worker delivers mail). Decrypts pending deliveries and prints them.
 *
 * Never expose this over HTTP and never run it against production data.
 */
if (existsSync('.env')) {
  loadEnvFile('.env');
}

const { values } = parseArgs({
  options: {
    limit: { type: 'string' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  console.log('Usage: pnpm peek-outbox -- [--limit 10] [--json]');
  process.exit(0);
}

const limit = values.limit === undefined ? 10 : Number(values.limit);

if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
  console.error('error: --limit must be an integer between 1 and 100');
  process.exit(1);
}

const config = loadConfig();
const logger = createLogger(config);
const database = createDatabase(config, logger);
const redis = createRedis(config, logger);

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
});

try {
  const deliveries = await otp.service.previewPendingDeliveries(limit);

  if (values.json) {
    console.log(JSON.stringify(deliveries, null, 2));
  } else if (deliveries.length === 0) {
    console.log('No pending deliveries.');
  } else {
    for (const delivery of deliveries) {
      console.log('');
      console.log(`outbox ${delivery.id}  verification ${delivery.verificationId}`);
      console.log(`  to:      ${delivery.payload.to}`);
      console.log(`  code:    ${delivery.payload.code}`);
      console.log(`  expires: ${delivery.payload.expiresAt}`);
      if (delivery.payload.metadata) {
        console.log(`  meta:    ${JSON.stringify(delivery.payload.metadata)}`);
      }
    }
    console.log('');
  }
} finally {
  await database.pool.end();
  redis.disconnect();
}
