import type { FastifyBaseLogger } from 'fastify';
import type { AppInstance } from './fastify.js';

export interface HealthDependencies {
  checkPostgres: () => Promise<unknown>;
  checkRedis: () => Promise<unknown>;
}

type CheckStatus = 'ok' | 'down';

export function registerHealthRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: HealthDependencies,
): void {
  // Liveness: is the process running? Never touches a dependency, so a
  // transient database blip cannot trigger a container restart.
  app.get('/health/live', async () => ({ status: 'ok' }));

  // Readiness: should traffic be routed here? Fails with 503 and names the
  // dependency that is down so the failure is diagnosable from the response.
  app.get('/health/ready', async (_request, reply) => {
    const checks: Record<'postgres' | 'redis', CheckStatus> = {
      postgres: 'ok',
      redis: 'ok',
    };

    try {
      await deps.checkPostgres();
    } catch {
      checks.postgres = 'down';
    }

    try {
      await deps.checkRedis();
    } catch {
      checks.redis = 'down';
    }

    const healthy = checks.postgres === 'ok' && checks.redis === 'ok';

    return reply.code(healthy ? 200 : 503).send({
      status: healthy ? 'ok' : 'unavailable',
      checks,
    });
  });
}
