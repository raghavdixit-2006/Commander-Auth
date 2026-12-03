import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyBaseLogger } from 'fastify';
import type { AppInstance } from './fastify.js';

/**
 * Public marketing and sign-up pages. Like the console, these are plain files
 * loaded once at startup: no bundler, no CDN, no build step.
 */
const DEFAULT_ROOT = fileURLToPath(new URL('../../public/site/', import.meta.url));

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

export interface SiteAssets {
  index: string;
  signup: string;
  login: string;
  css: string;
  js: string;
  config: string;
  brandMark: string;
  font: Buffer;
}

export async function loadSiteAssets(root = DEFAULT_ROOT): Promise<SiteAssets> {
  const [index, signup, login, css, js, config, brandMark, font] = await Promise.all([
    readFile(join(root, 'index.html'), 'utf8'),
    readFile(join(root, 'signup.html'), 'utf8'),
    readFile(join(root, 'login.html'), 'utf8'),
    readFile(join(root, 'site.css'), 'utf8'),
    readFile(join(root, 'site.js'), 'utf8'),
    readFile(join(root, 'config.js'), 'utf8'),
    readFile(join(root, 'brand-mark.svg'), 'utf8'),
    readFile(join(root, 'fonts', 'figtree-latin-var.woff2')),
  ]);

  return { index, signup, login, css, js, config, brandMark, font };
}

export interface SiteOptions {
  assets: SiteAssets;
}

export function registerSite<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  options: SiteOptions,
): void {
  const headers = {
    'content-security-policy': CONTENT_SECURITY_POLICY,
    'cache-control': 'no-store',
  };

  app.get('/', async (_request, reply) =>
    reply.headers(headers).type('text/html; charset=utf-8').send(options.assets.index),
  );

  for (const path of ['/signup', '/signup.html']) {
    app.get(path, async (_request, reply) =>
      reply.headers(headers).type('text/html; charset=utf-8').send(options.assets.signup),
    );
  }

  for (const path of ['/login', '/login.html']) {
    app.get(path, async (_request, reply) =>
      reply.headers(headers).type('text/html; charset=utf-8').send(options.assets.login),
    );
  }

  app.get('/site.css', async (_request, reply) =>
    reply.headers(headers).type('text/css; charset=utf-8').send(options.assets.css),
  );

  app.get('/site.js', async (_request, reply) =>
    reply.headers(headers).type('text/javascript; charset=utf-8').send(options.assets.js),
  );

  app.get('/site-config.js', async (_request, reply) =>
    reply.headers(headers).type('text/javascript; charset=utf-8').send(options.assets.config),
  );

  app.get('/brand-mark.svg', async (_request, reply) =>
    reply.headers(headers).type('image/svg+xml; charset=utf-8').send(options.assets.brandMark),
  );

  // Figtree is self-hosted because the content security policy forbids a font
  // CDN. The file is the variable Latin subset (weights 100-900).
  app.get('/fonts/figtree-latin-var.woff2', async (_request, reply) =>
    reply
      .headers({ 'cache-control': 'public, max-age=31536000, immutable' })
      .type('font/woff2')
      .send(options.assets.font),
  );
}
