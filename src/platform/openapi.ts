import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyBaseLogger } from 'fastify';
import type { AppInstance } from './fastify.js';

/**
 * Operation-level security requirement for every authenticated route. Fastify
 * documents it; the actual check is the auth guard's preHandler.
 */
export const BEARER_SECURITY: Array<Record<string, string[]>> = [{ bearerAuth: [] }];

/** Console routes accept a browser session, never an API key. */
export const COOKIE_SECURITY: Array<Record<string, string[]>> = [{ sessionCookie: [] }];

/**
 * RFC 9457 problem details, inlined into each route's response schema.
 *
 * It is intentionally not referenced with `$ref`: Fastify compiles response
 * schemas with fast-json-stringify, which does not share @fastify/swagger's
 * component store, so a `$ref` to `#/components/schemas/...` would fail at
 * serialisation time.
 */
export const problemDetailsSchema: Record<string, unknown> = {
  type: 'object',
  required: ['type', 'title', 'status', 'detail', 'instance', 'code', 'requestId'],
  properties: {
    type: { type: 'string', format: 'uri' },
    title: { type: 'string' },
    status: { type: 'integer' },
    detail: { type: 'string' },
    instance: { type: 'string' },
    code: { type: 'string', description: 'Stable machine-readable error code.' },
    requestId: { type: 'string' },
    errors: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'message'],
        properties: {
          path: { type: 'string' },
          message: { type: 'string' },
        },
      },
    },
  },
};

/** Response map shared by every documented operation. */
export function errorResponses(): Record<string, unknown> {
  return {
    '4xx': problemDetailsSchema,
    '5xx': problemDetailsSchema,
  };
}

export interface OpenApiOptions {
  /** When false, neither the spec nor the UI is registered. */
  enabled: boolean;
  version: string;
}

/**
 * Registers the OpenAPI generator and the interactive documentation UI.
 *
 * Must be called before route registration: @fastify/swagger captures schemas
 * through an `onRoute` hook. The spec is served at `/docs/json` and the UI at
 * `/docs`.
 */
export function registerOpenApi<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  options: OpenApiOptions,
): Promise<void> {
  if (!options.enabled) {
    return Promise.resolve();
  }

  // Await each registration: @fastify/swagger captures routes through an
  // `onRoute` hook, so the hook must be installed before the first route is
  // added. A queued (unawaited) plugin would only run at `ready()`, which is
  // too late for routes registered synchronously after this call.
  return registerOpenApiPlugins(app, options);
}

async function registerOpenApiPlugins<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  options: OpenApiOptions,
): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Commander Auth API',
        version: options.version,
        description: [
          'Multi-tenant email OTP-as-a-Service.',
          'Errors use RFC 9457 problem details. Branch on the `code` field, which is stable, rather than on `title` or `detail`.',
        ].join('\n\n'),
      },
      tags: [
        { name: 'Health', description: 'Liveness and readiness probes.' },
        { name: 'Clients', description: 'Tenant profile and branding.' },
        { name: 'OTP', description: 'Generate, resend, verify, and inspect challenges.' },
        { name: 'Deliveries', description: 'Email delivery attempts.' },
        { name: 'Usage', description: 'Tenant-scoped event counts.' },
        { name: 'API keys', description: 'Issue, list, and revoke tenant API keys.' },
        { name: 'Console', description: 'Browser sign-up, sign-in, and organization switching.' },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            description: 'API key in `Authorization: Bearer <key>` or `X-API-Key: <key>`.',
          },
          sessionCookie: {
            type: 'apiKey',
            in: 'cookie',
            name: 'cauth_session',
            description: 'httpOnly session cookie set by the console sign-in routes.',
          },
        },
        schemas: {
          ProblemDetails: problemDetailsSchema,
        },
      },
    },
  });

  app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
    staticCSP: true,
  });

  await app.after();
}
