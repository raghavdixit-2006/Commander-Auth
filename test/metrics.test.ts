import type { AddressInfo } from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError, registerErrorHandlers } from '../src/platform/errors.js';
import {
  createHttpMetrics,
  createWorkerMetrics,
  type HttpMetrics,
  METRICS_PATH,
  registerHttpMetrics,
  registerMetricsRoute,
  startMetricsServer,
} from '../src/platform/metrics.js';

const apps: FastifyInstance[] = [];

async function buildApp(options: { token?: string; metrics?: HttpMetrics } = {}): Promise<{
  app: FastifyInstance;
  metrics: HttpMetrics;
}> {
  const metrics = options.metrics ?? createHttpMetrics();
  const app = Fastify({ genReqId: () => 'req_test' });

  registerErrorHandlers(app, metrics);
  registerHttpMetrics(app, metrics);

  app.get('/ping', async () => ({ ok: true }));
  app.get('/teapot', async () => {
    throw new AppError({ status: 418, code: 'TEAPOT', message: 'short and stout' });
  });

  registerMetricsRoute(app, {
    registry: metrics.registry,
    ...(options.token !== undefined ? { token: options.token } : {}),
  });

  await app.ready();
  apps.push(app);

  return { app, metrics };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('metrics', () => {
  it('counts requests by method, route template, and status', async () => {
    const { app } = await buildApp();

    expect((await app.inject({ method: 'GET', url: '/ping' })).statusCode).toBe(200);

    const response = await app.inject({ method: 'GET', url: METRICS_PATH });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.body).toContain(
      'otpaas_http_requests_total{method="GET",route="/ping",status="200"} 1',
    );
    expect(response.body).toContain('otpaas_http_request_duration_seconds_bucket');
    expect(response.body).toContain('otpaas_nodejs_eventloop_lag_seconds');
    // Worker-only series must not appear on the API, where they would read 0.
    expect(response.body).not.toContain('otpaas_worker_heartbeat');
    expect(response.body).not.toContain('otpaas_email_deliveries_total');
  });

  it('does not count scrapes of the metrics endpoint itself', async () => {
    const { app } = await buildApp();

    await app.inject({ method: 'GET', url: METRICS_PATH });
    const response = await app.inject({ method: 'GET', url: METRICS_PATH });

    expect(response.body).not.toContain('route="/metrics"');
  });

  it('counts errors by stable code', async () => {
    const { app } = await buildApp();

    expect((await app.inject({ method: 'GET', url: '/teapot' })).statusCode).toBe(418);

    const response = await app.inject({ method: 'GET', url: METRICS_PATH });

    expect(response.body).toContain(
      'otpaas_http_errors_total{route="/teapot",code="TEAPOT",status="418"} 1',
    );
  });

  it('requires the metrics token when one is configured', async () => {
    const { app } = await buildApp({ token: 'scrape-secret' });

    const missing = await app.inject({ method: 'GET', url: METRICS_PATH });
    expect(missing.statusCode).toBe(401);
    expect(missing.headers['www-authenticate']).toBe('Bearer');
    expect(missing.json()).toMatchObject({ code: 'UNAUTHORIZED' });

    const wrong = await app.inject({
      method: 'GET',
      url: METRICS_PATH,
      headers: { authorization: 'Bearer nope' },
    });
    expect(wrong.statusCode).toBe(401);

    const correct = await app.inject({
      method: 'GET',
      url: METRICS_PATH,
      headers: { authorization: 'Bearer scrape-secret' },
    });
    expect(correct.statusCode).toBe(200);
    expect(correct.body).toContain('otpaas_http_requests_total');
  });

  it('serves the worker registry on a standalone port', async () => {
    const metrics = createWorkerMetrics();
    metrics.emailDeliveries.inc({ provider: 'mailpit', outcome: 'sent' });

    const server = await startMetricsServer({
      registry: metrics.registry,
      port: 0,
      host: '127.0.0.1',
      token: 'worker-secret',
    });

    try {
      const address = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${address.port}`;

      expect((await fetch(`${base}/metrics`)).status).toBe(401);
      expect((await fetch(`${base}/nope`)).status).toBe(404);

      const response = await fetch(`${base}/metrics`, {
        headers: { authorization: 'Bearer worker-secret' },
      });

      expect(response.status).toBe(200);

      const body = await response.text();

      expect(body).toContain('otpaas_email_deliveries_total{provider="mailpit",outcome="sent"} 1');
      expect(body).toContain('otpaas_worker_heartbeat_timestamp_seconds');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
