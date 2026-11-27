import type { FastifyBaseLogger } from 'fastify';
import { type AuthGuard, requireClient } from '../../../platform/auth-context.js';
import type { AppInstance } from '../../../platform/fastify.js';
import { BEARER_SECURITY, errorResponses } from '../../../platform/openapi.js';
import type { UsageService } from './service.js';

export interface UsageRouteDependencies {
  authenticate: AuthGuard;
  service: UsageService;
}

const usageSummaryResponse: Record<string, unknown> = {
  type: 'object',
  required: ['clientId', 'from', 'to', 'total', 'counts'],
  properties: {
    clientId: { type: 'string', format: 'uuid' },
    from: { type: 'string', format: 'date-time' },
    to: { type: 'string', format: 'date-time' },
    total: { type: 'integer', minimum: 0 },
    counts: {
      type: 'object',
      required: ['otp.generated', 'otp.resent', 'otp.verified', 'email.sent', 'email.failed'],
      properties: {
        'otp.generated': { type: 'integer', minimum: 0 },
        'otp.resent': { type: 'integer', minimum: 0 },
        'otp.verified': { type: 'integer', minimum: 0 },
        'email.sent': { type: 'integer', minimum: 0 },
        'email.failed': { type: 'integer', minimum: 0 },
      },
    },
  },
};

const summaryQuery: Record<string, unknown> = {
  type: 'object',
  properties: {
    from: {
      type: 'string',
      description: 'ISO 8601 date or date-time. Defaults to 30 days before `to`.',
    },
    to: {
      type: 'string',
      description: 'ISO 8601 date or date-time. Defaults to now.',
    },
  },
};

export function registerUsageRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: UsageRouteDependencies,
): void {
  app.get(
    '/v1/usage/summary',
    {
      preHandler: deps.authenticate('usage:read'),
      schema: {
        tags: ['Usage'],
        summary: 'Get tenant usage counts',
        description:
          'Counts usage events for the authenticated tenant. The window defaults to 30 days and cannot exceed one year.',
        security: BEARER_SECURITY,
        querystring: summaryQuery,
        response: {
          200: usageSummaryResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);

      return deps.service.summary(client.clientId, request.query);
    },
  );
}
