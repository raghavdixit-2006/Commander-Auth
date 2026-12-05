import { readFile } from 'node:fs/promises';
import type { IncomingHttpHeaders } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyHttpProxy from '@fastify/http-proxy';
import fastifyStatic from '@fastify/static';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyServerOptions,
} from 'fastify';
import { SECURITY_HEADERS } from './security.js';

const DEFAULT_DIST = fileURLToPath(new URL('../dist/', import.meta.url));

export interface BuildServerOptions {
  backendUrl: string;
  distDir?: string;
  logger?: FastifyServerOptions['logger'];
  bodyLimit?: number;
}

interface PageEntries {
  site: string;
  console: string;
  guide: string;
}

/**
 * The subset of a Fastify request the proxy rewrite needs. Keeping it
 * structural avoids coupling to the plugin's generic request union.
 */
interface ProxyRequest {
  headers: IncomingHttpHeaders;
  ip: string;
  hostname: string;
  protocol: string;
}

async function loadPages(distDir: string): Promise<PageEntries> {
  try {
    const [site, consolePage, guide] = await Promise.all([
      readFile(join(distDir, 'index.html'), 'utf8'),
      readFile(join(distDir, 'dashboard', 'index.html'), 'utf8'),
      readFile(join(distDir, 'dashboard', 'guide', 'index.html'), 'utf8'),
    ]);

    return { site, console: consolePage, guide };
  } catch (error) {
    throw new Error(
      `Could not read the Vite build in ${distDir}. Run "pnpm build" before starting the server.`,
      { cause: error },
    );
  }
}

function pageHeaders(): Record<string, string> {
  return { ...SECURITY_HEADERS, 'cache-control': 'no-store' };
}

function sendPage(reply: FastifyReply, html: string): FastifyReply {
  return reply.headers(pageHeaders()).type('text/html; charset=utf-8').send(html);
}

function isProxiedPath(url: string): boolean {
  const path = url.split('?', 1)[0] ?? '';

  return path === '/v1' || path.startsWith('/v1/') || path === '/docs' || path.startsWith('/docs/');
}

async function registerStatic(app: FastifyInstance, distDir: string): Promise<void> {
  const setHeaders = (reply: FastifyReply): void => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      reply.header(name, value);
    }
  };

  await app.register(fastifyStatic, {
    root: join(distDir, 'assets'),
    prefix: '/assets/',
    decorateReply: false,
    maxAge: '1y',
    immutable: true,
    setHeaders,
  });

  await app.register(fastifyStatic, {
    root: join(distDir, 'fonts'),
    prefix: '/fonts/',
    decorateReply: false,
    maxAge: '1y',
    immutable: true,
    setHeaders,
  });

  await app.register(fastifyStatic, {
    root: join(distDir, 'favicon'),
    prefix: '/favicon/',
    decorateReply: false,
    maxAge: '1h',
    setHeaders,
  });
}

async function registerProxy(app: FastifyInstance, backendUrl: string): Promise<void> {
  const upstream = new URL(backendUrl).origin;

  const options = {
    upstream,
    internalRewriteLocationHeader: false,
    undici: {
      headersTimeout: 30_000,
      bodyTimeout: 30_000,
    },
    replyOptions: {
      rewriteRequestHeaders: (
        request: ProxyRequest,
        headers: IncomingHttpHeaders,
      ): IncomingHttpHeaders => {
        const incoming = request.headers['x-forwarded-for'];
        const chain = Array.isArray(incoming) ? incoming.join(', ') : incoming;

        headers['x-forwarded-for'] =
          chain !== undefined && chain.length > 0 ? `${chain}, ${request.ip}` : request.ip;

        headers['x-forwarded-host'] = request.headers.host ?? request.hostname;

        const incomingProto = request.headers['x-forwarded-proto'];
        const proto = Array.isArray(incomingProto) ? incomingProto[0] : incomingProto;
        headers['x-forwarded-proto'] = proto ?? request.protocol;

        return headers;
      },
    },
  };

  await app.register(fastifyHttpProxy, { ...options, prefix: '/v1', rewritePrefix: '/v1' });
  await app.register(fastifyHttpProxy, { ...options, prefix: '/docs', rewritePrefix: '/docs' });
}

function registerPages(app: FastifyInstance, pages: PageEntries): void {
  app.addHook('onSend', async (request, reply, payload) => {
    if (isProxiedPath(request.url) && !reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }

    return payload;
  });

  app.get('/', async (_request, reply) => sendPage(reply, pages.site));
  app.get('/login', async (_request, reply) => sendPage(reply, pages.site));
  app.get('/signup', async (_request, reply) => sendPage(reply, pages.site));
  app.get('/privacy', async (_request, reply) => sendPage(reply, pages.site));
  app.get('/terms', async (_request, reply) => sendPage(reply, pages.site));

  app.get('/dashboard', async (_request, reply) =>
    reply.headers(pageHeaders()).redirect('/dashboard/', 302),
  );
  app.get('/dashboard/', async (_request, reply) => sendPage(reply, pages.console));
  app.get('/dashboard/guide', async (_request, reply) => sendPage(reply, pages.guide));

  app.get('/login.html', async (_request, reply) =>
    reply.headers(pageHeaders()).redirect('/login', 301),
  );
  app.get('/signup.html', async (_request, reply) =>
    reply.headers(pageHeaders()).redirect('/signup', 301),
  );
  app.get('/dashboard/guide.html', async (_request, reply) =>
    reply.headers(pageHeaders()).redirect('/dashboard/guide', 301),
  );

  app.get('/healthz', async (_request, reply) =>
    reply
      .headers({ ...SECURITY_HEADERS, 'cache-control': 'no-store' })
      .type('application/json; charset=utf-8')
      .send({ status: 'ok' }),
  );

  app.setNotFoundHandler(async (_request, reply) =>
    reply.code(404).headers(pageHeaders()).type('text/html; charset=utf-8').send(pages.site),
  );
}

export async function buildServer(options: BuildServerOptions): Promise<FastifyInstance> {
  const distDir = options.distDir ?? DEFAULT_DIST;
  const pages = await loadPages(distDir);

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: options.bodyLimit ?? 1_048_576,
    requestTimeout: 30_000,
  });

  await registerStatic(app, distDir);
  await registerProxy(app, options.backendUrl);
  registerPages(app, pages);

  return app;
}
