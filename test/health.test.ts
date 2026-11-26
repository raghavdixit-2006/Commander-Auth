import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerHealthRoutes } from '../src/platform/health.js';

interface DependencyState {
  postgres: boolean;
  redis: boolean;
}

const apps: FastifyInstance[] = [];

async function buildApp(state: DependencyState): Promise<FastifyInstance> {
  const app = Fastify();

  registerHealthRoutes(app, {
    checkPostgres: async () => {
      if (!state.postgres) {
        throw new Error('postgres is down');
      }
      return { rows: [] };
    },
    checkRedis: async () => {
      if (!state.redis) {
        throw new Error('redis is down');
      }
      return 'PONG';
    },
  });

  await app.ready();
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('health routes', () => {
  it('reports live without touching dependencies', async () => {
    const app = await buildApp({ postgres: false, redis: false });

    const response = await app.inject({ method: 'GET', url: '/health/live' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('reports ready when both dependencies answer', async () => {
    const app = await buildApp({ postgres: true, redis: true });

    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      checks: { postgres: 'ok', redis: 'ok' },
    });
  });

  it('returns 503 and names the dependency that is down', async () => {
    const app = await buildApp({ postgres: false, redis: true });

    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'unavailable',
      checks: { postgres: 'down', redis: 'ok' },
    });
  });

  it('returns 503 when both dependencies are down', async () => {
    const app = await buildApp({ postgres: false, redis: false });

    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'unavailable',
      checks: { postgres: 'down', redis: 'down' },
    });
  });
});
