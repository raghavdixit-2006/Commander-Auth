import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import type { AuthGuard } from '../../platform/auth-context.js';
import type { AppInstance } from '../../platform/fastify.js';
import { DrizzleOtpRepository } from './internal/repository.js';
import { registerOtpRoutes } from './internal/routes.js';
import { type OtpLimits, OtpService } from './internal/service.js';
import { RedisChallengeStore } from './internal/store.js';

/**
 * Public interface of the OTP module. The HTTP routes, the Redis challenge
 * store, and the outbox write all live behind this factory.
 */
export interface CreateOtpModuleOptions {
  db: NodePgDatabase;
  redis: Redis;
  hmacSecret: string;
  hmacSecretVersion: number;
  /** 32-byte AES key, hex encoded. Encrypts outbox payloads at rest. */
  encryptionKey: string;
  limits: OtpLimits;
  now?: () => Date;
  onError?: (error: unknown, context: string) => void;
}

export interface OtpModule {
  service: OtpService;
  registerRoutes<L extends FastifyBaseLogger>(
    app: AppInstance<L>,
    deps: { authenticate: AuthGuard },
  ): void;
}

export function createOtpModule(options: CreateOtpModuleOptions): OtpModule {
  const repository = new DrizzleOtpRepository(options.db);
  const store = new RedisChallengeStore(options.redis);

  const service = new OtpService({
    repository,
    store,
    hmacSecret: options.hmacSecret,
    hmacSecretVersion: options.hmacSecretVersion,
    encryptionKey: options.encryptionKey,
    limits: options.limits,
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });

  return {
    service,
    registerRoutes(app, deps) {
      registerOtpRoutes(app, { authenticate: deps.authenticate, service });
    },
  };
}

export type { OtpApi } from './internal/routes.js';
export type {
  GenerateOtpInput,
  OtpDeliveryPayload,
  ResendOtpInput,
  VerificationStatus,
  VerificationView,
  VerifyOtpInput,
} from './internal/schema.js';
export type { OtpLimits, PendingDelivery, RequestContext, VerifyView } from './internal/service.js';
