import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDashboardAssets, registerDashboard } from '../src/platform/dashboard.js';

let root: string;
let app: FastifyInstance;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'otpaas-dashboard-'));

  await Promise.all([
    writeFile(join(root, 'index.html'), '<!doctype html><title>Console</title>'),
    writeFile(join(root, 'app.css'), 'body { color: #111; }'),
    writeFile(join(root, 'app.js'), 'console.log("console");'),
    writeFile(join(root, 'config.js'), 'window.OTPAAS_API_BASE = "";'),
    writeFile(join(root, 'guide.html'), '<!doctype html><title>Guide</title>'),
    writeFile(join(root, 'guide.css'), 'body { color: #222; }'),
    writeFile(join(root, 'guide.js'), 'console.log("guide");'),
  ]);

  app = Fastify({ genReqId: () => 'req_test' });
  registerDashboard(app, { assets: await loadDashboardAssets(root) });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await rm(root, { recursive: true, force: true });
});

describe('loadDashboardAssets', () => {
  it('reads the seven files from the supplied root', async () => {
    await expect(loadDashboardAssets(root)).resolves.toEqual({
      html: '<!doctype html><title>Console</title>',
      css: 'body { color: #111; }',
      js: 'console.log("console");',
      config: 'window.OTPAAS_API_BASE = "";',
      guideHtml: '<!doctype html><title>Guide</title>',
      guideCss: 'body { color: #222; }',
      guideJs: 'console.log("guide");',
    });
  });

  it('rejects a root without the assets', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'otpaas-dashboard-empty-'));

    try {
      await expect(loadDashboardAssets(empty)).rejects.toThrow();
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe('dashboard routes', () => {
  it('redirects /dashboard to the trailing-slash path', async () => {
    const response = await app.inject({ method: 'GET', url: '/dashboard' });

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('/dashboard/');
  });

  it('serves the shell with a strict CSP and no caching', async () => {
    const response = await app.inject({ method: 'GET', url: '/dashboard/' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.headers['content-security-policy']).toContain("script-src 'self'");
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(response.body).toContain('<title>Console</title>');
  });

  it('serves the stylesheet and scripts with their own content types', async () => {
    const css = await app.inject({ method: 'GET', url: '/dashboard/app.css' });
    const js = await app.inject({ method: 'GET', url: '/dashboard/app.js' });
    const config = await app.inject({ method: 'GET', url: '/dashboard/config.js' });

    expect(css.statusCode).toBe(200);
    expect(css.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(css.body).toBe('body { color: #111; }');
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(js.body).toBe('console.log("console");');
    expect(config.statusCode).toBe(200);
    expect(config.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(config.body).toBe('window.OTPAAS_API_BASE = "";');
  });

  it('serves the guide at both spellings with the same strict headers', async () => {
    for (const url of ['/dashboard/guide', '/dashboard/guide.html']) {
      const response = await app.inject({ method: 'GET', url });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-security-policy']).toContain("default-src 'none'");
      expect(response.body).toContain('<title>Guide</title>');
    }
  });

  it('serves the guide stylesheet', async () => {
    const response = await app.inject({ method: 'GET', url: '/dashboard/guide.css' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(response.body).toBe('body { color: #222; }');
  });

  it('serves the guide copy-button script', async () => {
    const response = await app.inject({ method: 'GET', url: '/dashboard/guide.js' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(response.body).toBe('console.log("guide");');
  });

  it('does not expose other files', async () => {
    const response = await app.inject({ method: 'GET', url: '/dashboard/secrets.txt' });

    expect(response.statusCode).toBe(404);
  });
});
