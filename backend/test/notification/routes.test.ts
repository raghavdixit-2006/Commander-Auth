import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuthenticator } from '../../src/modules/auth/internal/guard.js';
import {
  type NotificationReadApi,
  registerNotificationRoutes,
} from '../../src/modules/notification/internal/routes.js';
import type { AuthenticatedClient } from '../../src/platform/auth-context.js';
import { AppError, registerErrorHandlers } from '../../src/platform/errors.js';

const identities: Record<string, AuthenticatedClient> = {
  reader: { clientId: 'client-1', apiKeyId: 'key-1', scopes: ['otp:read'] },
  writer: { clientId: 'client-1', apiKeyId: 'key-2', scopes: ['otp:write'] },
};

const validator = {
  async validate(rawKey: string): Promise<AuthenticatedClient> {
    const identity = identities[rawKey];

    if (!identity) {
      throw new AppError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'A valid API key is required.',
      });
    }

    return identity;
  },
};

interface Calls {
  list?: { clientId: string; query: unknown };
}

function createApi(calls: Calls): NotificationReadApi {
  return {
    async list(clientId, query) {
      calls.list = { clientId, query };
      return { items: [], nextCursor: null };
    },
  };
}

const apps: FastifyInstance[] = [];

async function buildApp(calls: Calls): Promise<FastifyInstance> {
  const app = Fastify({ genReqId: () => 'req_test' });

  registerErrorHandlers(app);
  registerNotificationRoutes(app, {
    authenticate: createAuthenticator(validator),
    service: createApi(calls),
  });

  await app.ready();
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('GET /v1/notifications/deliveries', () => {
  it('requires an API key', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'GET',
      url: '/v1/notifications/deliveries',
    });

    expect(response.statusCode).toBe(401);
  });

  it('requires otp:read', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'GET',
      url: '/v1/notifications/deliveries',
      headers: { authorization: 'Bearer writer' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
  });

  it('lists deliveries for the caller and forwards pagination', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'GET',
      url: '/v1/notifications/deliveries?limit=5&cursor=abc',
      headers: { authorization: 'Bearer reader' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [], nextCursor: null });
    expect(calls.list).toEqual({
      clientId: 'client-1',
      query: { limit: 5, cursor: 'abc' },
    });
  });
});
