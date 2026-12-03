import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigError } from '../src/platform/config.js';
import { isOriginAllowed, parseAllowedOrigins, registerCors } from '../src/platform/cors.js';

describe('parseAllowedOrigins', () => {
  it('returns an empty list when unset or blank', () => {
    expect(parseAllowedOrigins(undefined)).toEqual([]);
    expect(parseAllowedOrigins('')).toEqual([]);
    expect(parseAllowedOrigins('   ')).toEqual([]);
    expect(parseAllowedOrigins(', ,')).toEqual([]);
  });

  it('splits, trims, and lowercases entries', () => {
    expect(
      parseAllowedOrigins(' https://App.Example.com , https://*.Preview.Example.com '),
    ).toEqual(['https://app.example.com', 'https://*.preview.example.com']);
  });

  it('accepts an explicit port', () => {
    expect(parseAllowedOrigins('http://localhost:3000')).toEqual(['http://localhost:3000']);
  });

  it('rejects malformed entries instead of silently ignoring them', () => {
    expect(() => parseAllowedOrigins('app.example.com')).toThrow(ConfigError);
    expect(() => parseAllowedOrigins('https://app.example.com/path')).toThrow(ConfigError);
    expect(() => parseAllowedOrigins('*')).toThrow(ConfigError);
    expect(() => parseAllowedOrigins('https://app.example.com, nope')).toThrow(ConfigError);
  });
});

describe('isOriginAllowed', () => {
  const allowed = ['https://app.example.com', 'https://*.preview.example.com'];

  it('matches exact origins only', () => {
    expect(isOriginAllowed('https://app.example.com', allowed)).toBe(true);
    expect(isOriginAllowed('https://app.example.com:443', allowed)).toBe(false);
    expect(isOriginAllowed('http://app.example.com', allowed)).toBe(false);
    expect(isOriginAllowed('https://other.example.com', allowed)).toBe(false);
  });

  it('matches one wildcard label and any subdomain depth', () => {
    expect(isOriginAllowed('https://tenant.preview.example.com', allowed)).toBe(true);
    expect(isOriginAllowed('https://tenant-git-main-team.preview.example.com', allowed)).toBe(true);
    expect(isOriginAllowed('https://a.b.preview.example.com', allowed)).toBe(true);
  });

  it('does not match the wildcard apex or a lookalike domain', () => {
    expect(isOriginAllowed('https://preview.example.com', allowed)).toBe(false);
    expect(isOriginAllowed('https://notpreview.example.com', allowed)).toBe(false);
    expect(isOriginAllowed('https://preview.example.com.evil.com', allowed)).toBe(false);
  });

  it('does not match a different scheme', () => {
    expect(isOriginAllowed('http://tenant.preview.example.com', allowed)).toBe(false);
  });
});

describe('registerCors', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ genReqId: () => 'req_test' });
    await registerCors(app, ['https://app.example.com', 'https://*.preview.example.com']);
    app.get('/v1/ping', async () => ({ ok: true }));
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('answers a preflight for an allowed origin', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/v1/ping',
      headers: {
        origin: 'https://tenant.preview.example.com',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type',
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(
      'https://tenant.preview.example.com',
    );
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-headers']).toContain('authorization');
    expect(response.headers['access-control-max-age']).toBe('600');
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('adds the origin header to an allowed actual request', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/ping',
      headers: { origin: 'https://app.example.com' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe('https://app.example.com');
    expect(response.headers['access-control-expose-headers']).toContain('retry-after');
  });

  it('does not add CORS headers for a disallowed origin', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/ping',
      headers: { origin: 'https://evil.example.com' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not add CORS headers when no origin is sent', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/ping' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('leaves the API unchanged when the allowlist is empty', async () => {
    const sameOrigin = Fastify({ genReqId: () => 'req_test' });
    await registerCors(sameOrigin, []);
    sameOrigin.get('/v1/ping', async () => ({ ok: true }));
    await sameOrigin.ready();

    try {
      const response = await sameOrigin.inject({
        method: 'GET',
        url: '/v1/ping',
        headers: { origin: 'https://app.example.com' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await sameOrigin.close();
    }
  });
});
