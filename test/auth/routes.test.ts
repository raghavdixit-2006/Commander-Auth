import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuthenticator } from '../../src/modules/auth/internal/guard.js';
import { type AuthApi, registerAuthRoutes } from '../../src/modules/auth/internal/routes.js';
import type {
  ApiKeySummary,
  CreateApiKeyInput,
  CreatedApiKey,
} from '../../src/modules/auth/internal/service.js';
import type { AuthenticatedClient } from '../../src/platform/auth-context.js';
import { AppError, registerErrorHandlers } from '../../src/platform/errors.js';

const KEY_ID = '00000000-0000-4000-8000-0000000000a1';
const MISSING_ID = '00000000-0000-4000-8000-0000000000ff';

const summary: ApiKeySummary = {
  id: KEY_ID,
  projectId: null,
  publicIdentifier: '0123456789abcdef',
  environment: 'live',
  label: 'CI',
  scopes: ['otp:read'],
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const identities: Record<string, AuthenticatedClient> = {
  manager: {
    clientId: 'client-1',
    apiKeyId: 'caller-key',
    scopes: ['keys:manage', 'otp:read'],
  },
  reader: { clientId: 'client-1', apiKeyId: 'reader-key', scopes: ['otp:read'] },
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
  list?: string;
  create?: CreateApiKeyInput;
  revoke?: { id: string; clientId: string };
}

function createApi(calls: Calls): AuthApi {
  return {
    async listApiKeys(clientId) {
      calls.list = clientId;
      return [summary];
    },
    async createApiKey(input): Promise<CreatedApiKey> {
      calls.create = input;
      return { ...summary, key: 'otpaas_live_0123456789abcdef_secret' };
    },
    async revokeApiKey(id, clientId) {
      calls.revoke = { id, clientId };
      return id === MISSING_ID ? null : summary;
    },
  };
}

const apps: FastifyInstance[] = [];

async function buildApp(calls: Calls): Promise<FastifyInstance> {
  const app = Fastify({ genReqId: () => 'req_test' });

  registerErrorHandlers(app);
  registerAuthRoutes(app, {
    authenticate: createAuthenticator(validator),
    service: createApi(calls),
  });

  await app.ready();
  apps.push(app);
  return app;
}

const auth = (key: string) => ({ authorization: `Bearer ${key}` });

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('GET /v1/api-keys', () => {
  it('requires an API key', async () => {
    const app = await buildApp({});

    const response = await app.inject({ method: 'GET', url: '/v1/api-keys' });

    expect(response.statusCode).toBe(401);
  });

  it('requires keys:manage', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'GET',
      url: '/v1/api-keys',
      headers: auth('reader'),
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
  });

  it('lists the tenant keys and reports the caller scopes', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'GET',
      url: '/v1/api-keys',
      headers: auth('manager'),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [summary],
      caller: { keyId: 'caller-key', scopes: ['keys:manage', 'otp:read'] },
    });
    expect(calls.list).toBe('client-1');
  });
});

describe('POST /v1/api-keys', () => {
  it('defaults new keys to the caller scopes', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/api-keys',
      headers: auth('manager'),
      payload: {},
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ id: KEY_ID, key: expect.stringContaining('otpaas_') });
    expect(calls.create).toMatchObject({
      clientId: 'client-1',
      scopes: ['keys:manage', 'otp:read'],
      environment: 'live',
      expiresAt: null,
    });
  });

  it('accepts a requested subset of the caller scopes', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/api-keys',
      headers: auth('manager'),
      payload: { label: 'CI', scopes: ['otp:read'], environment: 'test' },
    });

    expect(response.statusCode).toBe(201);
    expect(calls.create).toMatchObject({
      label: 'CI',
      scopes: ['otp:read'],
      environment: 'test',
    });
  });

  it('refuses to grant a scope the caller does not hold', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/api-keys',
      headers: auth('manager'),
      payload: { scopes: ['otp:read', 'client:write'] },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
    expect(calls.create).toBeUndefined();
  });

  it('rejects an expiry in the past', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/api-keys',
      headers: auth('manager'),
      payload: { expiresAt: '2020-01-01T00:00:00.000Z' },
    });

    expect(response.statusCode).toBe(400);
    expect(calls.create).toBeUndefined();
  });
});

describe('DELETE /v1/api-keys/:id', () => {
  it('returns 404 for a key outside the tenant', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'DELETE',
      url: `/v1/api-keys/${MISSING_ID}`,
      headers: auth('manager'),
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'API_KEY_NOT_FOUND' });
  });

  it('revokes within the caller tenant', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'DELETE',
      url: `/v1/api-keys/${KEY_ID}`,
      headers: auth('manager'),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(summary);
    expect(calls.revoke).toEqual({ id: KEY_ID, clientId: 'client-1' });
  });
});
