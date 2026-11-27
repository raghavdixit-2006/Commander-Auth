import type { FastifyBaseLogger } from 'fastify';
import { type AuthGuard, requireClient } from '../../../platform/auth-context.js';
import type { AppInstance } from '../../../platform/fastify.js';
import type { UsageService } from './service.js';

export interface UsageRouteDependencies {
  authenticate: AuthGuard;
  service: UsageService;
}

export function registerUsageRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: UsageRouteDependencies,
): void {
  app.get('/v1/usage/summary', { preHandler: deps.authenticate('usage:read') }, async (request) => {
    const client = requireClient(request);

    return deps.service.summary(client.clientId, request.query);
  });
}
