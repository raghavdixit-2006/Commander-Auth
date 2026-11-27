import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import type { AuthGuard } from '../../platform/auth-context.js';
import type { OutboxHandoff } from '../../platform/delivery.js';
import type { AppInstance } from '../../platform/fastify.js';
import type { OutboxBacklog } from '../../platform/ops.js';
import type { UsageRecorder } from '../../platform/usage.js';
import { createOutboxHandoff } from './internal/handoff.js';
import { DrizzleOtpRepository } from './internal/repository.js';
import { registerOtpRoutes } from './internal/routes.js';
import { type OtpLimits, OtpService } from './internal/service.js';
import { RedisChallengeStore } from './internal/store.js';

/** Outbox handoff tuning. Defaults suit a single worker in local development. */
export interface OutboxOptions {
  /** Claims after this many attempts are marked DEAD (default 10). */
  maxAttempts?: number;
  /** Seconds a claim stays exclusive (default 60). */
  leaseSeconds?: number;
}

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
  outbox?: OutboxOptions;
  /** Fire-and-forget usage events; failures are reported, never surfaced. */
  recordUsage?: UsageRecorder;
  now?: () => Date;
  onError?: (error: unknown, context: string) => void;
}

export interface OtpModule {
  service: OtpService;
  /** Consumed by the delivery worker to move outbox rows into delivery. */
  handoff: OutboxHandoff;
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
    ...(options.recordUsage !== undefined ? { recordUsage: options.recordUsage } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });

  const handoff = createOutboxHandoff({
    repository,
    encryptionKey: options.encryptionKey,
    maxAttempts: options.outbox?.maxAttempts ?? 10,
    leaseSeconds: options.outbox?.leaseSeconds ?? 60,
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });

  return {
    service,
    handoff,
    registerRoutes(app, deps) {
      registerOtpRoutes(app, { authenticate: deps.authenticate, service });
    },
  };
}

/** Out-of-band maintenance surface used by the retention and ops jobs. */
export interface OtpMaintenance {
  backlog(): Promise<OutboxBacklog>;
  purgeBefore(cutoff: Date, limit: number): Promise<number>;
  /** Deletes keys whose replay window has closed (`expires_at < cutoff`). */
  purgeExpiredIdempotency(cutoff: Date, limit: number): Promise<number>;
}

export function createOtpMaintenance(db: NodePgDatabase): OtpMaintenance {
  const repository = new DrizzleOtpRepository(db);

  return {
    backlog: () => repository.backlog(),
    purgeBefore: (cutoff, limit) => repository.purgeBefore(cutoff, limit),
    purgeExpiredIdempotency: (cutoff, limit) => repository.purgeExpiredIdempotency(cutoff, limit),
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
