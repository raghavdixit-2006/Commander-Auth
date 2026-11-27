import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuthenticator } from '../../src/modules/auth/internal/guard.js';
import { registerClientsRoutes } from '../../src/modules/clients/internal/routes.js';
import type { ClientProfile } from '../../src/modules/clients/internal/schema.js';
import type { AuthenticatedClient } from '../../src/platform/auth-context.js';
import { AppError, registerErrorHandlers } from '../../src/platform/errors.js';

const profile: ClientProfile = {
  id: '00000000-0000-4000-8000-000000000001',
  companyName: 'Acme Corporation',
  email: 'admin@acme.test',
  status: 'ACTIVE',
  displayName: 'Acme',
  logoUrl: null,
  brandColor: '#2563EB',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const identities: Record<string, AuthenticatedClient> = {
  full: { clientId: profile.id, apiKeyId: 'key-1', scopes: ['client:read'] },
  scoped: { clientId: profile.id, apiKeyId: 'key-2', scopes: ['otp:write'] },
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

const apps: FastifyInstance[] = [];

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ genReqId: () => 'req_test' });

  registerErrorHandlers(app);
  registerClientsRoutes(app, {
    authenticate: createAuthenticator(validator),
    getClient: async (clientId) => {
      if (clientId !== profile.id) {
        throw new AppError({ status: 404, code: 'CLIENT_NOT_FOUND', message: 'Client not found.' });
      }
      return profile;
    },
  });

  await app.ready();
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('GET /v1/clients/me', () => {
  it('requires an API key', async () => {
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/v1/clients/me' });

    expect(response.statusCode).toBe(401);
  });

  it('requires the client:read scope', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/v1/clients/me',
      headers: { authorization: 'Bearer scoped' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
  });

  it('returns the authenticated client profile', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/v1/clients/me',
      headers: { authorization: 'Bearer full' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(profile);
  });
});
