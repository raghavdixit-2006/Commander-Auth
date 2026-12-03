import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyBaseLogger } from 'fastify';
import type { AppInstance } from './fastify.js';

/**
 * Static tenant console. Six files, no build step, and no external requests:
 * everything is loaded into memory once at startup so serving a page never
 * touches the disk.
 *
 * The path is resolved from this module rather than `process.cwd()` so it works
 * from both `src/platform/` (tsx) and `dist/platform/` (the production image).
 */
const DEFAULT_ROOT = fileURLToPath(new URL('../../public/dashboard/', import.meta.url));

/**
 * `default-src 'none'` denies everything not listed. Scripts and styles are
 * same-origin files only, so the dashboard cannot load a CDN, an inline
 * handler, or an eval'd string. `img-src` allows tenant logos over HTTPS.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: https:",
  "connect-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export interface DashboardAssets {
  html: string;
  css: string;
  js: string;
  config: string;
  guideHtml: string;
  guideCss: string;
  guideJs: string;
}

export async function loadDashboardAssets(root = DEFAULT_ROOT): Promise<DashboardAssets> {
  const [html, css, js, config, guideHtml, guideCss, guideJs] = await Promise.all([
    readFile(join(root, 'index.html'), 'utf8'),
    readFile(join(root, 'app.css'), 'utf8'),
    readFile(join(root, 'app.js'), 'utf8'),
    readFile(join(root, 'config.js'), 'utf8'),
    readFile(join(root, 'guide.html'), 'utf8'),
    readFile(join(root, 'guide.css'), 'utf8'),
    readFile(join(root, 'guide.js'), 'utf8'),
  ]);

  return { html, css, js, config, guideHtml, guideCss, guideJs };
}

export interface DashboardOptions {
  assets: DashboardAssets;
}

export function registerDashboard<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  options: DashboardOptions,
): void {
  const headers = {
    'content-security-policy': CONTENT_SECURITY_POLICY,
    'cache-control': 'no-store',
  };

  app.get('/dashboard', async (_request, reply) => reply.redirect('/dashboard/', 302));

  app.get('/dashboard/', async (_request, reply) =>
    reply.headers(headers).type('text/html; charset=utf-8').send(options.assets.html),
  );

  app.get('/dashboard/app.css', async (_request, reply) =>
    reply.headers(headers).type('text/css; charset=utf-8').send(options.assets.css),
  );

  app.get('/dashboard/app.js', async (_request, reply) =>
    reply.headers(headers).type('text/javascript; charset=utf-8').send(options.assets.js),
  );

  app.get('/dashboard/config.js', async (_request, reply) =>
    reply.headers(headers).type('text/javascript; charset=utf-8').send(options.assets.config),
  );

  // The guide is generated from `docs/user-guide.md` by `pnpm docs:guide`.
  // Both spellings are served so a link works with or without Vercel's
  // `cleanUrls` rewriting.
  app.get('/dashboard/guide', async (_request, reply) =>
    reply.headers(headers).type('text/html; charset=utf-8').send(options.assets.guideHtml),
  );

  app.get('/dashboard/guide.html', async (_request, reply) =>
    reply.headers(headers).type('text/html; charset=utf-8').send(options.assets.guideHtml),
  );

  app.get('/dashboard/guide.css', async (_request, reply) =>
    reply.headers(headers).type('text/css; charset=utf-8').send(options.assets.guideCss),
  );

  app.get('/dashboard/guide.js', async (_request, reply) =>
    reply.headers(headers).type('text/javascript; charset=utf-8').send(options.assets.guideJs),
  );
}
