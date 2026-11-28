import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger } from 'fastify';
import type { AuthGuard } from '../../platform/auth-context.js';
import type { AppInstance } from '../../platform/fastify.js';
import { DrizzleClientsRepository } from './internal/repository.js';
import { registerClientsRoutes } from './internal/routes.js';
import { ClientsService } from './internal/service.js';

/**
 * Public interface of the clients module.
 *
 * Everything outside `modules/clients/` imports from this file only. The
 * `internal/` directory is off limits and enforced by Biome's
 * `noRestrictedImports` rule.
 */
export interface ClientsModule {
  service: ClientsService;
  /**
   * Registers this module's HTTP routes. The auth guard is injected so the
   * module never imports the auth module's internals.
   */
  registerRoutes<L extends FastifyBaseLogger>(
    app: AppInstance<L>,
    deps: { authenticate: AuthGuard },
  ): void;
}

export function createClientsModule(db: NodePgDatabase): ClientsModule {
  const repository = new DrizzleClientsRepository(db);
  const service = new ClientsService(repository);

  return {
    service,
    registerRoutes(app, deps) {
      registerClientsRoutes(app, {
        authenticate: deps.authenticate,
        getClient: (clientId) => service.getClient(clientId),
        updateClient: (clientId, input) => service.updateProfile(clientId, input),
      });
    },
  };
}

export type {
  ClientProfile,
  CreateClientInput,
  UpdateClientProfileInput,
} from './internal/schema.js';
