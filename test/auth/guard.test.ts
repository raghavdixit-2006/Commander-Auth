import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuthenticator } from '../../src/modules/auth/internal/guard.js';
import type { AuthenticatedClient } from '../../src/platform/auth-context.js';
import { AppError, registerErrorHandlers } from '../../src/platform/errors.js';

const apps: FastifyInstance[] = [];

const clients: Record<string, AuthenticatedClient> = {
  'good-key': { clientId: 'client-1', apiKeyId: 'key-1', scopes: ['client:read'] },
  'read-only-key': { clientId: 'client-1', apiKeyId: 'key-2', scopes: [] },
};

const validator = {
  async validate(rawKey: string): Promise<AuthenticatedClient> {
    const client = clients[rawKey];

    if (!client) {
      throw new AppError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'A valid API key is required.',
      });
    }

    return client;
  },
};

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ genReqId: () => 'req_test' });

  registerErrorHandlers(app);
  app.get(
    '/protected',
    { preHandler: createAuthenticator(validator)('client:read') },
    async (request) => ({ client: request.client }),
  );
  app.get('/open', { preHandler: createAuthenticator(validator)() }, async (request) => ({
    client: request.client,
  }));

  await app.ready();
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('auth guard', () => {
  it('returns 401 when no key is supplied', async () => {
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/protected' });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('returns 401 when the key is unknown', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/protected',
      headers: { authorization: 'Bearer nope' },
    });

    expect(response.statusCode).toBe(401);
  });

  it('accepts Authorization: Bearer, case-insensitively', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/protected',
      headers: { authorization: 'bearer good-key' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      client: { clientId: 'client-1', apiKeyId: 'key-1', scopes: ['client:read'] },
    });
  });

  it('accepts X-API-Key as an alternative', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/protected',
      headers: { 'x-api-key': 'good-key' },
    });

    expect(response.statusCode).toBe(200);
  });

  it('returns 403 when the key lacks the required scope', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/protected',
      headers: { authorization: 'Bearer read-only-key' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      code: 'INSUFFICIENT_SCOPE',
      detail: 'This API key does not have the "client:read" scope.',
    });
  });

  it('authenticates without a required scope', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/open',
      headers: { authorization: 'Bearer read-only-key' },
    });

    expect(response.statusCode).toBe(200);
  });
});
