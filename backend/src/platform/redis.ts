import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { AppConfig } from './config.js';

export function createRedis(config: AppConfig, logger: Logger): Redis {
  const redis = new Redis(config.REDIS_URL, {
    // Fail fast instead of buffering commands behind a dead connection.
    // OTP operations must fail closed, not hang.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 2,
    connectTimeout: 5_000,
  });

  redis.on('error', (error) => {
    logger.error({ err: error }, 'redis error');
  });

  return redis;
}
