import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadSiteAssets, registerSite } from '../src/platform/site.js';

const brandMark = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>';

let root: string;
let app: FastifyInstance;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'cauth-site-'));
  await mkdir(join(root, 'fonts'));

  await Promise.all([
    writeFile(join(root, 'index.html'), '<!doctype html><title>Home</title>'),
    writeFile(join(root, 'signup.html'), '<!doctype html><title>Sign up</title>'),
    writeFile(join(root, 'login.html'), '<!doctype html><title>Sign in</title>'),
    writeFile(join(root, 'site.css'), 'body { color: #111; }'),
    writeFile(join(root, 'site.js'), 'console.log("site");'),
    writeFile(join(root, 'config.js'), 'window.CAUTH_API_BASE = "";'),
    writeFile(join(root, 'brand-mark.svg'), brandMark),
    writeFile(join(root, 'fonts', 'figtree-latin-var.woff2'), 'font'),
  ]);

  app = Fastify({ genReqId: () => 'req_test' });
  registerSite(app, { assets: await loadSiteAssets(root) });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await rm(root, { recursive: true, force: true });
});

describe('loadSiteAssets', () => {
  it('reads every site file from the supplied root', async () => {
    await expect(loadSiteAssets(root)).resolves.toMatchObject({
      index: '<!doctype html><title>Home</title>',
      signup: '<!doctype html><title>Sign up</title>',
      login: '<!doctype html><title>Sign in</title>',
      css: 'body { color: #111; }',
      js: 'console.log("site");',
      config: 'window.CAUTH_API_BASE = "";',
      brandMark,
    });
  });

  it('rejects a root without the assets', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'cauth-site-empty-'));

    try {
      await expect(loadSiteAssets(empty)).rejects.toThrow();
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe('site routes', () => {
  it('serves the brand mark as an SVG with the site CSP and no caching', async () => {
    const response = await app.inject({ method: 'GET', url: '/brand-mark.svg' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/svg+xml; charset=utf-8');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.body).toBe(brandMark);
  });
});
