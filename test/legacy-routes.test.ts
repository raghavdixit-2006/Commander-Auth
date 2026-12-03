import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerErrorHandlers } from '../src/platform/errors.js';
import { registerHealthRoutes } from '../src/platform/health.js';
import { registerOpenApi } from '../src/platform/openapi.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify({ genReqId: () => 'req_test' });

  await registerOpenApi(app, { enabled: true, version: 'test' });
  registerErrorHandlers(app);
  registerHealthRoutes(app, {
    checkPostgres: async () => undefined,
    checkRedis: async () => undefined,
  });

  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

describe('removed legacy UI routes', () => {
  it.each(['/', '/login', '/signup', '/dashboard/', '/dashboard/guide'])(
    'returns a problem+json 404 for %s',
    async (url) => {
      const response = await app.inject({ method: 'GET', url });

      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toContain('application/problem+json');
      expect(response.json()).toMatchObject({
        status: 404,
        code: 'NOT_FOUND',
        instance: url,
      });
    },
  );

  it('keeps the API docs and liveness probe working', async () => {
    const docs = await app.inject({ method: 'GET', url: '/docs' });
    const live = await app.inject({ method: 'GET', url: '/health/live' });

    expect(docs.statusCode).toBe(200);
    expect(live.statusCode).toBe(200);
  });

  it('returns 404 for /docs when OpenAPI is disabled', async () => {
    const disabled = Fastify({ genReqId: () => 'req_test' });

    try {
      await registerOpenApi(disabled, { enabled: false, version: 'test' });
      registerErrorHandlers(disabled);
      await disabled.ready();

      const response = await disabled.inject({ method: 'GET', url: '/docs' });

      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'NOT_FOUND' });
    } finally {
      await disabled.close();
    }
  });
});
