import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../server/routes.js';

const LEGACY_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const PAGE_TOKENS = {
  site: '<title>site entry</title>',
  console: '<title>console entry</title>',
  guide: '<title>guide entry</title>',
};

interface ReceivedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

let upstream: Server;
let backendUrl: string;
let distDir: string;
let app: FastifyInstance | null = null;
const received: ReceivedRequest[] = [];

function html(title: string): string {
  return `<!doctype html><html><head>${title}</head><body>placeholder</body></html>`;
}

async function startUpstream(): Promise<void> {
  upstream = createServer((request, response) => {
    const chunks: Buffer[] = [];

    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const url = new URL(request.url ?? '/', 'http://upstream');
      const body = Buffer.concat(chunks).toString('utf8');

      received.push({
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body,
      });

      if (url.pathname === '/v1/echo') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ method: request.method, body, headers: request.headers }));
        return;
      }

      if (url.pathname === '/v1/cookies') {
        response.setHeader('set-cookie', ['a=1; Path=/; HttpOnly', 'b=2; Path=/; SameSite=Lax']);
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('cookies');
        return;
      }

      if (url.pathname === '/v1/redirect') {
        response.writeHead(302, { location: '/v1/target' });
        response.end();
        return;
      }

      if (url.pathname === '/v1/status') {
        const code = Number(url.searchParams.get('code') ?? '500');
        response.writeHead(code, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code }));
        return;
      }

      if (url.pathname === '/docs/') {
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
          'cache-control': 'no-store',
        });
        response.end('<html><body>swagger</body></html>');
        return;
      }

      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('upstream not found');
    });
  });

  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));

  const address = upstream.address();

  if (typeof address !== 'object' || address === null) {
    throw new Error('upstream did not expose an address');
  }

  backendUrl = `http://127.0.0.1:${(address as AddressInfo).port}`;
}

async function createDist(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'cauth-frontend-'));

  await mkdir(join(root, 'dashboard', 'guide'), { recursive: true });
  await mkdir(join(root, 'assets'), { recursive: true });
  await mkdir(join(root, 'fonts'), { recursive: true });
  await mkdir(join(root, 'favicon'), { recursive: true });

  await Promise.all([
    writeFile(join(root, 'index.html'), html(PAGE_TOKENS.site)),
    writeFile(join(root, 'dashboard', 'index.html'), html(PAGE_TOKENS.console)),
    writeFile(join(root, 'dashboard', 'guide', 'index.html'), html(PAGE_TOKENS.guide)),
    writeFile(join(root, 'assets', 'app-abc123.js'), 'console.log("app");'),
    writeFile(join(root, 'fonts', 'figtree.woff2'), Buffer.from([0, 1, 2, 3])),
    writeFile(join(root, 'favicon', 'brand-mark.svg'), '<svg></svg>'),
  ]);

  return root;
}

beforeAll(async () => {
  await startUpstream();
  distDir = await createDist();
});

beforeEach(async () => {
  received.length = 0;
  app = await buildServer({ backendUrl, distDir, logger: false });
});

afterEach(async () => {
  if (app !== null) {
    await app.close();
    app = null;
  }
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    upstream.close((error) => (error ? reject(error) : resolve()));
  });
  await rm(distDir, { recursive: true, force: true });
});

function currentApp(): FastifyInstance {
  if (app === null) {
    throw new Error('server not built');
  }

  return app;
}

describe('page routes', () => {
  it('serves the three entries with the legacy security headers', async () => {
    const expectations = [
      { url: '/', token: PAGE_TOKENS.site },
      { url: '/login', token: PAGE_TOKENS.site },
      { url: '/signup', token: PAGE_TOKENS.site },
      { url: '/privacy', token: PAGE_TOKENS.site },
      { url: '/terms', token: PAGE_TOKENS.site },
      { url: '/dashboard/', token: PAGE_TOKENS.console },
      { url: '/dashboard/guide', token: PAGE_TOKENS.guide },
    ];

    for (const { url, token } of expectations) {
      const response = await currentApp().inject({ method: 'GET', url });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-security-policy']).toBe(LEGACY_CSP);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.body).toContain(token);
    }
  });

  it('redirects the console root and the legacy .html paths', async () => {
    const dashboard = await currentApp().inject({ method: 'GET', url: '/dashboard' });
    expect(dashboard.statusCode).toBe(302);
    expect(dashboard.headers.location).toBe('/dashboard/');

    const expectations = [
      { url: '/login.html', location: '/login' },
      { url: '/signup.html', location: '/signup' },
      { url: '/dashboard/guide.html', location: '/dashboard/guide' },
    ];

    for (const { url, location } of expectations) {
      const response = await currentApp().inject({ method: 'GET', url });
      expect(response.statusCode).toBe(301);
      expect(response.headers.location).toBe(location);
    }
  });

  it('serves the site entry with status 404 for unknown pages', async () => {
    const response = await currentApp().inject({ method: 'GET', url: '/not-a-page' });

    expect(response.statusCode).toBe(404);
    expect(response.body).toContain(PAGE_TOKENS.site);
    expect(response.headers['content-security-policy']).toBe(LEGACY_CSP);
    expect(received).toHaveLength(0);
  });

  it('serves its own health check', async () => {
    const response = await currentApp().inject({ method: 'GET', url: '/healthz' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });
});

describe('static assets', () => {
  it('serves hashed assets with immutable caching and security headers', async () => {
    const response = await currentApp().inject({ method: 'GET', url: '/assets/app-abc123.js' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.headers['content-security-policy']).toBe(LEGACY_CSP);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.body).toContain('console.log');
  });

  it('serves fonts with immutable caching', async () => {
    const response = await currentApp().inject({ method: 'GET', url: '/fonts/figtree.woff2' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });
});

describe('proxy', () => {
  it('passes a JSON POST body and the browser credentials through', async () => {
    const response = await currentApp().inject({
      method: 'POST',
      url: '/v1/echo',
      headers: {
        'content-type': 'application/json',
        host: 'app.example.com',
        origin: 'https://app.example.com',
        cookie: 'cauth_session=abc',
        authorization: 'Bearer test-key',
        'x-forwarded-for': '198.51.100.7',
      },
      payload: { hello: 'world' },
    });

    expect(response.statusCode).toBe(200);

    const seen = received.at(-1);
    expect(seen).toBeDefined();
    expect(seen?.body).toBe(JSON.stringify({ hello: 'world' }));
    expect(seen?.headers.host).toBe(new URL(backendUrl).host);
    expect(seen?.headers.origin).toBe('https://app.example.com');
    expect(seen?.headers.cookie).toBe('cauth_session=abc');
    expect(seen?.headers.authorization).toBe('Bearer test-key');
    expect(seen?.headers['x-forwarded-for']).toBe('198.51.100.7, 127.0.0.1');
    expect(seen?.headers['x-forwarded-host']).toBe('app.example.com');
    expect(seen?.headers['x-forwarded-proto']).toBe('http');

    expect(response.json()).toMatchObject({ method: 'POST', body: '{"hello":"world"}' });
  });

  it('passes two Set-Cookie headers through', async () => {
    const response = await currentApp().inject({ method: 'GET', url: '/v1/cookies' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['set-cookie']).toEqual([
      'a=1; Path=/; HttpOnly',
      'b=2; Path=/; SameSite=Lax',
    ]);
  });

  it('passes error statuses through', async () => {
    for (const code of [401, 403, 500]) {
      const response = await currentApp().inject({
        method: 'GET',
        url: `/v1/status?code=${code}`,
      });

      expect(response.statusCode).toBe(code);
      expect(response.json()).toEqual({ code });
    }
  });

  it('passes a redirect through without rewriting its location', async () => {
    const response = await currentApp().inject({ method: 'GET', url: '/v1/redirect' });

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('/v1/target');
  });

  it('keeps the upstream documentation headers untouched', async () => {
    const response = await currentApp().inject({ method: 'GET', url: '/docs/' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toContain('swagger');
  });

  it('does not proxy health or metrics paths', async () => {
    for (const url of ['/metrics', '/health/ready', '/health/live', '/admin']) {
      const response = await currentApp().inject({ method: 'GET', url });
      expect(response.statusCode).toBe(404);
      expect(response.body).toContain(PAGE_TOKENS.site);
    }

    expect(received).toHaveLength(0);
  });

  it('closes cleanly', async () => {
    const running = currentApp();
    app = null;

    await expect(running.close()).resolves.toBeUndefined();
  });
});
