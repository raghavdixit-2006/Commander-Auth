import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, toTrustProxy } from '../src/platform/config.js';
import { assertTrustedOrigin } from '../src/platform/csrf.js';
import { AppError } from '../src/platform/errors.js';

const validEnv = {
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  API_KEY_PEPPER: 'test-pepper-with-at-least-32-characters',
  OTP_HMAC_SECRET: 'test-otp-hmac-secret-at-least-32-chars',
  OTP_ENCRYPTION_KEY: 'a'.repeat(64),
};

function request(method: string, headers: Record<string, string>): FastifyRequest {
  return { method, headers } as FastifyRequest;
}

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('assertTrustedOrigin', () => {
  it('allows a same-host origin', () => {
    expect(() =>
      assertTrustedOrigin(
        request('POST', {
          host: 'app.example.com',
          origin: 'https://app.example.com',
        }),
        [],
      ),
    ).not.toThrow();
  });

  it('allows an exact origin listed for a frontend proxy', () => {
    expect(() =>
      assertTrustedOrigin(
        request('DELETE', {
          host: 'api.example.com',
          origin: 'https://app.example.com',
        }),
        ['https://app.example.com'],
      ),
    ).not.toThrow();
  });

  it('rejects an unlisted origin with INVALID_ORIGIN', () => {
    try {
      assertTrustedOrigin(
        request('POST', {
          host: 'api.example.com',
          origin: 'https://evil.example.com',
        }),
        ['https://app.example.com'],
      );
      expect.unreachable('the origin should have been rejected');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(403);
      expect((error as AppError).code).toBe('INVALID_ORIGIN');
    }
  });

  it('allows a missing Origin header', () => {
    expect(() =>
      assertTrustedOrigin(request('POST', { host: 'api.example.com' }), []),
    ).not.toThrow();
  });

  it('skips safe methods even with a foreign origin', () => {
    expect(() =>
      assertTrustedOrigin(
        request('GET', {
          host: 'api.example.com',
          origin: 'https://evil.example.com',
        }),
        [],
      ),
    ).not.toThrow();
  });

  it('rejects a malformed origin', () => {
    expect(() =>
      assertTrustedOrigin(request('POST', { host: 'api.example.com', origin: 'not-a-url' }), []),
    ).toThrow(AppError);
  });
});

async function clientIp(trustProxy: ReturnType<typeof loadConfig>['TRUST_PROXY']): Promise<string> {
  const app = Fastify({ trustProxy: toTrustProxy(trustProxy) });

  app.get('/', async (request) => ({ ip: request.ip }));

  await app.ready();
  apps.push(app);

  const response = await app.inject({
    method: 'GET',
    url: '/',
    headers: { 'x-forwarded-for': '203.0.113.9' },
  });

  return response.json().ip;
}

describe('TRUST_PROXY', () => {
  it('ignores X-Forwarded-For when proxy trust is off', async () => {
    expect(await clientIp(loadConfig(validEnv).TRUST_PROXY)).toBe('127.0.0.1');
  });

  it('uses X-Forwarded-For for one trusted hop', async () => {
    expect(await clientIp(loadConfig({ ...validEnv, TRUST_PROXY: '1' }).TRUST_PROXY)).toBe(
      '203.0.113.9',
    );
  });

  it('uses X-Forwarded-For only when the peer is a listed proxy', async () => {
    expect(await clientIp(loadConfig({ ...validEnv, TRUST_PROXY: '127.0.0.1' }).TRUST_PROXY)).toBe(
      '203.0.113.9',
    );
  });
});
