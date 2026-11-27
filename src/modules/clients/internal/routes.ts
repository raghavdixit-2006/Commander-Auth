import type { FastifyBaseLogger } from 'fastify';
import { type AuthGuard, requireClient } from '../../../platform/auth-context.js';
import type { AppInstance } from '../../../platform/fastify.js';
import type { ClientProfile } from './schema.js';

export interface ClientsRouteDependencies {
  authenticate: AuthGuard;
  getClient: (clientId: string) => Promise<ClientProfile>;
}

export function registerClientsRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: ClientsRouteDependencies,
): void {
  app.get('/v1/clients/me', { preHandler: deps.authenticate('client:read') }, async (request) => {
    const client = requireClient(request);
    return deps.getClient(client.clientId);
  });
}
