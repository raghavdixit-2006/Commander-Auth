import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger } from 'fastify';
import type { AuthGuard } from '../../platform/auth-context.js';
import type { AppInstance } from '../../platform/fastify.js';
import { DrizzleUsageRepository } from './internal/repository.js';
import { registerUsageRoutes } from './internal/routes.js';
import { UsageService } from './internal/service.js';

export interface CreateUsageModuleOptions {
  db: NodePgDatabase;
  now?: () => Date;
}

export interface UsageModule {
  service: UsageService;
  registerRoutes<L extends FastifyBaseLogger>(
    app: AppInstance<L>,
    deps: { authenticate: AuthGuard },
  ): void;
}

export function createUsageModule(options: CreateUsageModuleOptions): UsageModule {
  const repository = new DrizzleUsageRepository(options.db);
  const service = new UsageService({
    repository,
    ...(options.now !== undefined ? { now: options.now } : {}),
  });

  return {
    service,
    registerRoutes(app, deps) {
      registerUsageRoutes(app, { authenticate: deps.authenticate, service });
    },
  };
}

export type { UsageSummary } from './internal/service.js';
