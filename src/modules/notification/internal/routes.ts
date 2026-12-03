import type { FastifyBaseLogger } from 'fastify';
import { type AuthGuard, requireClient } from '../../../platform/auth-context.js';
import type { AppInstance } from '../../../platform/fastify.js';
import { BEARER_SECURITY, errorResponses } from '../../../platform/openapi.js';
import type { DeliveryListPage } from './read-model.js';
import { DELIVERY_STATUSES } from './schema.js';

/** Narrow surface the routes need. `NotificationReadService` implements it. */
export interface NotificationReadApi {
  list(clientId: string, query: unknown): Promise<DeliveryListPage>;
}

export interface NotificationRouteDependencies {
  authenticate: AuthGuard;
  service: NotificationReadApi;
}

const deliveryItemResponse: Record<string, unknown> = {
  type: 'object',
  required: [
    'id',
    'verificationId',
    'provider',
    'status',
    'attempts',
    'maxAttempts',
    'lastError',
    'nextAttemptAt',
    'sentAt',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    verificationId: { type: 'string', format: 'uuid' },
    provider: { type: 'string' },
    status: { type: 'string', enum: [...DELIVERY_STATUSES] },
    attempts: { type: 'integer', minimum: 0 },
    maxAttempts: { type: 'integer', minimum: 1 },
    lastError: { type: 'string', nullable: true },
    nextAttemptAt: { type: 'string', format: 'date-time' },
    sentAt: { type: 'string', format: 'date-time', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

const deliveryListResponse: Record<string, unknown> = {
  type: 'object',
  required: ['items', 'nextCursor'],
  properties: {
    items: { type: 'array', items: deliveryItemResponse },
    nextCursor: {
      type: 'string',
      nullable: true,
      description: 'Pass as `cursor` to fetch the next page. Null on the last page.',
    },
  },
};

const deliveryListQuery: Record<string, unknown> = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
    cursor: { type: 'string', description: 'Opaque cursor returned by a previous page.' },
  },
};

export function registerNotificationRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: NotificationRouteDependencies,
): void {
  app.get(
    '/v1/notifications/deliveries',
    {
      preHandler: deps.authenticate('otp:read'),
      schema: {
        tags: ['Deliveries'],
        summary: 'List email deliveries',
        description:
          'Returns delivery attempts for the authenticated tenant, newest first. Recipients and encrypted payloads are never included.',
        security: BEARER_SECURITY,
        querystring: deliveryListQuery,
        response: {
          200: deliveryListResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);

      return deps.service.list(client.clientId, request.query);
    },
  );
}
