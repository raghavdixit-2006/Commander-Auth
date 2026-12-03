import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuthenticator } from '../../src/modules/auth/internal/guard.js';
import { type OtpApi, registerOtpRoutes } from '../../src/modules/otp/internal/routes.js';
import type { GenerateOtpInput, VerificationView } from '../../src/modules/otp/internal/schema.js';
import type { RequestContext, VerifyView } from '../../src/modules/otp/internal/service.js';
import type { AuthenticatedClient } from '../../src/platform/auth-context.js';
import { AppError, registerErrorHandlers } from '../../src/platform/errors.js';

const view: VerificationView = {
  id: '00000000-0000-4000-8000-0000000000aa',
  status: 'PENDING',
  attempts: 0,
  maxAttempts: 5,
  resendCount: 0,
  expiresAt: '2026-01-01T00:05:00.000Z',
  verifiedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const identities: Record<string, AuthenticatedClient> = {
  writer: { clientId: 'client-1', apiKeyId: 'key-1', scopes: ['otp:write'] },
  reader: { clientId: 'client-1', apiKeyId: 'key-2', scopes: ['otp:read'] },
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
  generate?: { input: GenerateOtpInput; context: RequestContext };
  resend?: { input: unknown; context: RequestContext };
  verify?: { input: unknown; context: RequestContext };
  status?: { id: string; clientId: string };
  list?: { clientId: string; query: unknown };
}

function createApi(calls: Calls): OtpApi {
  return {
    async generate(input, context) {
      calls.generate = { input, context };
      return view;
    },
    async resend(input, context) {
      calls.resend = { input, context };
      return { ...view, resendCount: 1 };
    },
    async verify(input, context) {
      calls.verify = { input, context };
      const verified: VerifyView = {
        ...view,
        status: 'VERIFIED',
        attempts: 1,
        attemptsRemaining: 4,
      };
      return verified;
    },
    async getStatus(id, clientId) {
      calls.status = { id, clientId };
      return view;
    },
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
  registerOtpRoutes(app, {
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

describe('OTP routes', () => {
  it('requires an API key', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'POST',
      url: '/v1/otp/generate',
      payload: { email: 'user@example.test' },
    });

    expect(response.statusCode).toBe(401);
  });

  it('requires otp:write to generate', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'POST',
      url: '/v1/otp/generate',
      headers: auth('reader'),
      payload: { email: 'user@example.test' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
  });

  it('creates a verification and sets Location', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/otp/generate',
      headers: auth('writer'),
      payload: { email: 'user@example.test', metadata: { orderId: '42' } },
    });

    expect(response.statusCode).toBe(201);
    expect(response.headers.location).toBe(`/v1/otp/verifications/${view.id}`);
    expect(response.json()).toEqual(view);
    expect(calls.generate?.input).toEqual({
      email: 'user@example.test',
      metadata: { orderId: '42' },
    });
    expect(calls.generate?.context.clientId).toBe('client-1');
    expect(calls.generate?.context.ip).toBe('127.0.0.1');
  });

  it('resends through the writer scope', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/otp/resend',
      headers: auth('writer'),
      payload: { verificationId: view.id },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: view.id, resendCount: 1 });
    expect(calls.resend?.input).toEqual({ verificationId: view.id });
  });

  it('verifies through the writer scope', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/otp/verify',
      headers: auth('writer'),
      payload: { verificationId: view.id, code: '123456' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'VERIFIED', attemptsRemaining: 4 });
    expect(calls.verify?.input).toEqual({ verificationId: view.id, code: '123456' });
  });

  it('reads status through the reader scope only', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const forbidden = await app.inject({
      method: 'GET',
      url: `/v1/otp/verifications/${view.id}`,
      headers: auth('writer'),
    });

    expect(forbidden.statusCode).toBe(403);

    const response = await app.inject({
      method: 'GET',
      url: `/v1/otp/verifications/${view.id}`,
      headers: auth('reader'),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(view);
    expect(calls.status).toEqual({ id: view.id, clientId: 'client-1' });
  });

  it('lists verifications through the reader scope with pagination and status', async () => {
    const calls: Calls = {};
    const app = await buildApp(calls);

    const response = await app.inject({
      method: 'GET',
      url: '/v1/otp/verifications?limit=2&cursor=abc&status=VERIFIED',
      headers: auth('reader'),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [], nextCursor: null });
    expect(calls.list).toEqual({
      clientId: 'client-1',
      query: { limit: 2, cursor: 'abc', status: 'VERIFIED' },
    });
  });

  it('refuses to list verifications with only otp:write', async () => {
    const app = await buildApp({});

    const response = await app.inject({
      method: 'GET',
      url: '/v1/otp/verifications',
      headers: auth('writer'),
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'INSUFFICIENT_SCOPE' });
  });
});
