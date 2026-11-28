import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuthenticator } from '../../src/modules/auth/internal/guard.js';
import { registerUsageRoutes } from '../../src/modules/usage/internal/routes.js';
import type { UsageService } from '../../src/modules/usage/internal/service.js';
import type { AuthenticatedClient } from '../../src/platform/auth-context.js';
import { AppError, registerErrorHandlers } from '../../src/platform/errors.js';

const identities: Record<string, AuthenticatedClient> = {
  usage: { clientId: 'client-1', apiKeyId: 'key-1', scopes: ['usage:read'] },
  client: { clientId: 'client-1', apiKeyId: 'key-2', scopes: ['client:read'] },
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
  summary?: { clientId: string; query: unknown };
  series?: { clientId: string; query: unknown };
}

function createApi(calls: Calls): UsageService {
  return {
    async summary(clientId: string, query: unknown) {
      calls.summary = { clientId, query };
      return {
        clientId,
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-02-01T00:00:00.000Z',
        total: 0,
        counts: {
          'otp.generated': 0,
          'otp.resent': 0,
          'otp.verified': 0,
          'email.sent': 0,
          'email.failed': 0,
        },
      };
    },
    async series(clientId: string, query: unknown) {
      calls.series = { clientId, query };
      return {
        clientId,
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-02-01T00:00:00.000Z',
        interval: 'day',
        points: [
          {
            bucket: '2026-01-01T00:00:00.000Z',
            counts: {
              'otp.generated': 0,
              'otp.resent': 0,
              'otp.verified': 0,
              'email.sent': 0,
              'email.failed': 0,
            },
          },
        ],
      };
    },
  } as unknown as UsageService;
}

const apps: FastifyInstance[] = [];

async function buildApp(calls: Calls): Promise<FastifyInstance> {
  const app = Fastify({ genReqId: () => 'req_test' });

  registerErrorHandlers(app);
  registerUsageRoutes(app, {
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

describe('usage routes', () => {
  it('requires an API key', async () => {
    const app = await buildApp({});

    const response = await app.inject({ method: 'GET', url: '/v1/usage/summary' });

    expect(response.statusCode).toBe(401);
  });

  it('requires usage:read', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'GET',
      url: '/v1/usage/summary',
      headers: { authorization: 'Bearer client' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
  });

  it('returns the caller-scoped summary and forwards the range', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'GET',
      url: '/v1/usage/summary?from=2026-01-01&to=2026-01-31',
      headers: { authorization: 'Bearer usage' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ clientId: 'client-1', total: 0 });
    expect(calls.summary?.clientId).toBe('client-1');
    expect(calls.summary?.query).toEqual({ from: '2026-01-01', to: '2026-01-31' });
  });

  it('returns the bucketed series for the caller and forwards the interval', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'GET',
      url: '/v1/usage/series?from=2026-01-01&to=2026-01-02&interval=hour',
      headers: { authorization: 'Bearer usage' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      clientId: 'client-1',
      interval: 'day',
      points: [{ bucket: '2026-01-01T00:00:00.000Z' }],
    });
    expect(calls.series?.clientId).toBe('client-1');
    expect(calls.series?.query).toEqual({
      from: '2026-01-01',
      to: '2026-01-02',
      interval: 'hour',
    });
  });

  it('rejects a series request without usage:read', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'GET',
      url: '/v1/usage/series',
      headers: { authorization: 'Bearer client' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
  });
});
