import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DrizzleClientsRepository } from './internal/repository.js';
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
}

export function createClientsModule(db: NodePgDatabase): ClientsModule {
  const repository = new DrizzleClientsRepository(db);
  return { service: new ClientsService(repository) };
}

export type { ClientProfile, CreateClientInput } from './internal/schema.js';
