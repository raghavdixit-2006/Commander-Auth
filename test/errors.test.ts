import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError, registerErrorHandlers } from '../src/platform/errors.js';

const apps: FastifyInstance[] = [];

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ genReqId: () => 'req_test' });

  registerErrorHandlers(app);

  app.get('/rate-limited', async () => {
    throw new AppError({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many requests for this email address.',
    });
  });

  app.get('/crash', async () => {
    throw new Error('database password is hunter2');
  });

  await app.ready();
  apps.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('error handling', () => {
  it('renders AppError as problem+json', async () => {
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/rate-limited' });

    expect(response.statusCode).toBe(429);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      detail: 'Too many requests for this email address.',
      requestId: 'req_test',
      instance: '/rate-limited',
    });
  });

  it('does not leak internal error messages', async () => {
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/crash' });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR',
      detail: 'An unexpected error occurred.',
    });
    expect(response.body).not.toContain('hunter2');
  });

  it('renders malformed JSON as a 400 instead of a 500', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'POST',
      url: '/rate-limited',
      headers: { 'content-type': 'application/json' },
      payload: '{"email":',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
  });

  it('renders unknown routes as problem+json 404', async () => {
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/does-not-exist' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('maps oversized bodies to 413 PAYLOAD_TOO_LARGE', async () => {
    const app = Fastify({ bodyLimit: 1024, genReqId: () => 'req_test' });

    registerErrorHandlers(app);
    app.post('/echo', async (request) => request.body);
    await app.ready();
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ value: 'x'.repeat(2048) }),
    });

    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE' });
  });
});
