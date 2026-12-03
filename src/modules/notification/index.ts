import { hostname } from 'node:os';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger } from 'fastify';
import type { Logger } from 'pino';
import type { AuthGuard } from '../../platform/auth-context.js';
import type { OutboxHandoff } from '../../platform/delivery.js';
import type { AppInstance } from '../../platform/fastify.js';
import type { DeliveryOutcome } from '../../platform/metrics.js';
import type { DeliveryBacklog } from '../../platform/ops.js';
import type { UsageRecorder } from '../../platform/usage.js';
import { createEmailProvider, type EmailProviderConfig } from './internal/providers.js';
import { type DeliveryListPage, NotificationReadService } from './internal/read-model.js';
import { DrizzleNotificationRepository } from './internal/repository.js';
import { registerNotificationRoutes } from './internal/routes.js';
import { type BrandingLookup, type DeliveryLimits, DeliveryWorker } from './internal/worker.js';

export interface CreateNotificationModuleOptions {
  db: NodePgDatabase;
  handoff: OutboxHandoff;
  providerConfig: EmailProviderConfig;
  limits: DeliveryLimits;
  /** Sender name used when a tenant has no display name. */
  defaultBrandName: string;
  getBranding?: BrandingLookup;
  recordUsage?: UsageRecorder;
  onDeliveryAttempt?: (outcome: DeliveryOutcome, provider: string) => void;
  workerId?: string;
  logger?: Pick<Logger, 'info' | 'warn' | 'error'>;
  onError?: (error: unknown, context: string) => void;
  now?: () => Date;
}

/**
 * Public interface of the notification module. It owns the delivery table and
 * the provider retry loop; the outbox stays with the OTP module.
 */
export interface NotificationModule {
  repository: DrizzleNotificationRepository;
  worker: DeliveryWorker;
}

export function createNotificationModule(
  options: CreateNotificationModuleOptions,
): NotificationModule {
  const repository = new DrizzleNotificationRepository(options.db);
  const provider = createEmailProvider(options.providerConfig);

  const worker = new DeliveryWorker({
    handoff: options.handoff,
    repository,
    provider,
    limits: options.limits,
    workerId: options.workerId ?? `${hostname()}:${process.pid}`,
    defaultBrandName: options.defaultBrandName,
    ...(options.getBranding !== undefined ? { getBranding: options.getBranding } : {}),
    ...(options.recordUsage !== undefined ? { recordUsage: options.recordUsage } : {}),
    ...(options.onDeliveryAttempt !== undefined
      ? { onDeliveryAttempt: options.onDeliveryAttempt }
      : {}),
    ...(options.logger !== undefined ? { logger: options.logger } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });

  return { repository, worker };
}

/**
 * Read-only surface for the API process. It never constructs a provider or a
 * worker, so serving delivery history cannot accidentally start a send loop.
 */
export interface NotificationReadModel {
  list(clientId: string, query: unknown): Promise<DeliveryListPage>;
  registerRoutes<L extends FastifyBaseLogger>(
    app: AppInstance<L>,
    deps: { authenticate: AuthGuard },
  ): void;
}

export function createNotificationReadModel(db: NodePgDatabase): NotificationReadModel {
  const repository = new DrizzleNotificationRepository(db);
  const service = new NotificationReadService(repository);

  return {
    list: (clientId, query) => service.list(clientId, query),
    registerRoutes(app, deps) {
      registerNotificationRoutes(app, { authenticate: deps.authenticate, service });
    },
  };
}

/** Out-of-band maintenance surface used by the retention and ops jobs. */
export interface NotificationMaintenance {
  backlog(): Promise<DeliveryBacklog>;
  purgeBefore(cutoff: Date, limit: number): Promise<number>;
}

export function createNotificationMaintenance(db: NodePgDatabase): NotificationMaintenance {
  const repository = new DrizzleNotificationRepository(db);

  return {
    backlog: () => repository.backlog(),
    purgeBefore: (cutoff, limit) => repository.purgeBefore(cutoff, limit),
  };
}

export {
  createEmailProvider,
  type EmailMessage,
  type EmailProvider,
  type EmailProviderConfig,
  type SendResult,
} from './internal/providers.js';
export type { DeliveryListItem, DeliveryListPage } from './internal/read-model.js';
export type { EmailBranding, RenderedEmail } from './internal/templates.js';
export { renderOtpEmail } from './internal/templates.js';
export type {
  BrandingLookup,
  DeliveryLimits,
  DeliveryWorker,
  TickResult,
} from './internal/worker.js';
