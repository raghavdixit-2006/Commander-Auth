import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Counter, collectDefaultMetrics, Gauge, Histogram, Registry } from '@prometheus-io/client';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { AppInstance } from './fastify.js';

/** Path served by the API and by the worker's standalone metrics server. */
export const METRICS_PATH = '/metrics';

export type DeliveryOutcome = 'sent' | 'retry' | 'dead';

/**
 * One registry per process. Passing it explicitly to every metric keeps tests
 * isolated and avoids the package's global default registry.
 */
export interface HttpMetrics {
  registry: Registry;
  httpRequests: Counter<'method' | 'route' | 'status'>;
  httpDuration: Histogram<'method' | 'route' | 'status'>;
  httpErrors: Counter<'route' | 'code' | 'status'>;
}

export interface WorkerMetrics {
  registry: Registry;
  emailDeliveries: Counter<'provider' | 'outcome'>;
  workerHeartbeat: Gauge;
}

/** Narrow surface used by the error handler. */
export type ErrorMetrics = Pick<HttpMetrics, 'httpErrors'>;

/**
 * The API registry. Worker-only gauges are deliberately absent: a gauge that
 * is never set would scrape as `0` and look like a dead worker.
 */
export function createHttpMetrics(): HttpMetrics {
  const registry = createRegistry();

  const httpRequests = new Counter({
    name: 'cauth_http_requests_total',
    help: 'HTTP requests by method, route template, and status code.',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });

  const httpDuration = new Histogram({
    name: 'cauth_http_request_duration_seconds',
    help: 'HTTP request duration in seconds.',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });

  const httpErrors = new Counter({
    name: 'cauth_http_errors_total',
    help: 'Error responses by route template, stable error code, and status code.',
    labelNames: ['route', 'code', 'status'],
    registers: [registry],
  });

  return { registry, httpRequests, httpDuration, httpErrors };
}

/** The worker registry: delivery outcomes and heartbeat, plus runtime metrics. */
export function createWorkerMetrics(): WorkerMetrics {
  const registry = createRegistry();

  const emailDeliveries = new Counter({
    name: 'cauth_email_deliveries_total',
    help: 'Email delivery attempts by provider and outcome (sent, retry, dead).',
    labelNames: ['provider', 'outcome'],
    registers: [registry],
  });

  const workerHeartbeat = new Gauge({
    name: 'cauth_worker_heartbeat_timestamp_seconds',
    help: 'Unix timestamp of the last successful delivery worker heartbeat.',
    registers: [registry],
  });

  return { registry, emailDeliveries, workerHeartbeat };
}

function createRegistry(): Registry {
  const registry = new Registry();

  // CPU, memory, GC, event loop lag, and file descriptors. The prefix keeps
  // every series under the same `cauth_` namespace.
  collectDefaultMetrics({ register: registry, prefix: 'cauth_' });

  return registry;
}

/**
 * The route template (`/v1/otp/verifications/:id`), never the raw URL. This
 * keeps label cardinality bounded and avoids leaking ids or email addresses.
 */
function routeLabel(request: Pick<FastifyRequest, 'routeOptions'>): string {
  return request.routeOptions.url ?? 'unmatched';
}

const requestStartedAt = new WeakMap<FastifyRequest, bigint>();

/**
 * Records one observation per completed request. `/metrics` itself is skipped
 * so a scrape does not change the numbers it is reading.
 */
export function registerHttpMetrics<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  metrics: HttpMetrics,
): void {
  app.addHook('onRequest', async (request) => {
    requestStartedAt.set(request, process.hrtime.bigint());
  });

  app.addHook('onResponse', async (request, reply) => {
    const startedAt = requestStartedAt.get(request);
    requestStartedAt.delete(request);

    if (startedAt === undefined || routeLabel(request) === METRICS_PATH) {
      return;
    }

    const labels = {
      method: request.method,
      route: routeLabel(request),
      status: String(reply.statusCode),
    };

    metrics.httpRequests.inc(labels);
    metrics.httpDuration.observe(labels, Number(process.hrtime.bigint() - startedAt) / 1e9);
  });
}

/** Called by the error handler so failures are countable by stable code. */
export function recordHttpError(
  metrics: ErrorMetrics | undefined,
  request: Pick<FastifyRequest, 'routeOptions'>,
  status: number,
  code: string,
): void {
  metrics?.httpErrors.inc({
    route: routeLabel(request),
    code,
    status: String(status),
  });
}

export interface MetricsRouteOptions {
  registry: Registry;
  /** When set, requests must send `Authorization: Bearer <token>`. */
  token?: string;
}

/**
 * Registers `GET /metrics` on the API server. Hidden from OpenAPI: it is an
 * operational endpoint, not part of the tenant API.
 */
export function registerMetricsRoute<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  options: MetricsRouteOptions,
): void {
  app.get(METRICS_PATH, { schema: { hide: true } }, async (request, reply) => {
    if (!hasValidToken(request.headers.authorization, options.token)) {
      // Inlined rather than thrown as AppError so this module stays free of a
      // runtime import cycle with the error handler.
      return reply
        .code(401)
        .header('www-authenticate', 'Bearer')
        .type('application/problem+json')
        .send({
          type: 'https://commander-auth.dev/problems/unauthorized',
          title: 'UNAUTHORIZED',
          status: 401,
          detail: 'A valid metrics token is required.',
          instance: request.url,
          code: 'UNAUTHORIZED',
          requestId: String(request.id),
        });
    }

    reply.header('cache-control', 'no-store').type(options.registry.contentType);

    return options.registry.metrics();
  });
}

export interface MetricsServerOptions {
  registry: Registry;
  port: number;
  host: string;
  token?: string;
  logger?: Pick<FastifyBaseLogger, 'info' | 'error'>;
}

/**
 * Standalone metrics endpoint for the worker, which has no HTTP server of its
 * own. Returns the listening server so the caller can close it on shutdown.
 */
export function startMetricsServer(options: MetricsServerOptions): Promise<Server> {
  const server = createServer((request, response) => {
    void handleMetricsRequest(request, response, options).catch((error: unknown) => {
      options.logger?.error({ err: error }, 'metrics request failed');

      if (!response.headersSent) {
        response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      }

      response.end('metrics collection failed\n');
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

async function handleMetricsRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: MetricsServerOptions,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost');

  if (request.method !== 'GET' || url.pathname !== METRICS_PATH) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('not found\n');
    return;
  }

  if (!hasValidToken(request.headers.authorization, options.token)) {
    response.writeHead(401, {
      'content-type': 'text/plain; charset=utf-8',
      'www-authenticate': 'Bearer',
      'cache-control': 'no-store',
    });
    response.end('unauthorized\n');
    return;
  }

  const body = await options.registry.metrics();

  response.writeHead(200, {
    'content-type': options.registry.contentType,
    'cache-control': 'no-store',
  });
  response.end(body);
}

/**
 * Constant-time comparison. The length check is required because
 * `timingSafeEqual` throws when the buffers differ in size.
 */
function hasValidToken(authorization: string | undefined, token: string | undefined): boolean {
  if (token === undefined) {
    return true;
  }

  if (!authorization?.startsWith('Bearer ')) {
    return false;
  }

  const provided = Buffer.from(authorization.slice('Bearer '.length), 'utf8');
  const expected = Buffer.from(token, 'utf8');

  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
