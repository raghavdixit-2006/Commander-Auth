import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerHealthRoutes } from '../src/platform/health.js';
import { registerOpenApi } from '../src/platform/openapi.js';

const apps: FastifyInstance[] = [];

async function buildApp(enabled = true): Promise<FastifyInstance> {
  const app = Fastify({ genReqId: () => 'req_test' });

  await registerOpenApi(app, { enabled, version: 'test' });
  registerHealthRoutes(app, {
    checkPostgres: async () => undefined,
    checkRedis: async () => undefined,
  });

  await app.ready();
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('OpenAPI', () => {
  it('serves a 3.1 spec that documents every health route', async () => {
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(response.statusCode).toBe(200);

    const spec = response.json() as {
      openapi: string;
      info: { title: string; version: string };
      paths: Record<string, unknown>;
      components: { securitySchemes: Record<string, unknown> };
    };

    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info).toMatchObject({ title: 'Commander Auth API', version: 'test' });
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/health/live', '/health/ready']),
    );
    expect(spec.components.securitySchemes.bearerAuth).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('serves the interactive documentation UI', async () => {
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/docs' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('swagger-ui');
  });

  it('registers nothing when disabled', async () => {
    const app = await buildApp(false);

    expect((await app.inject({ method: 'GET', url: '/docs/json' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404);
  });
});
