import type { FastifyBaseLogger } from 'fastify';
import { type AuthGuard, requireClient } from '../../../platform/auth-context.js';
import type { AppInstance } from '../../../platform/fastify.js';
import { BEARER_SECURITY, errorResponses } from '../../../platform/openapi.js';
import type { ClientProfile } from './schema.js';

export interface ClientsRouteDependencies {
  authenticate: AuthGuard;
  getClient: (clientId: string) => Promise<ClientProfile>;
  updateClient: (clientId: string, input: unknown) => Promise<ClientProfile>;
}

const clientProfileResponse: Record<string, unknown> = {
  type: 'object',
  required: [
    'id',
    'companyName',
    'email',
    'status',
    'displayName',
    'logoUrl',
    'brandColor',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    companyName: { type: 'string' },
    email: { type: 'string', format: 'email' },
    status: { type: 'string', enum: ['ACTIVE', 'SUSPENDED'] },
    displayName: { type: 'string', nullable: true },
    logoUrl: { type: 'string', format: 'uri', nullable: true },
    brandColor: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

const updateClientBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    displayName: {
      type: ['string', 'null'],
      minLength: 1,
      maxLength: 100,
      description: 'Sender name used in the OTP email. Null clears it.',
    },
    logoUrl: {
      type: ['string', 'null'],
      format: 'uri',
      pattern: '^https://',
      description: 'HTTPS logo shown in the OTP email. Null clears it.',
    },
    brandColor: {
      type: ['string', 'null'],
      pattern: '^#[0-9A-Fa-f]{6}$',
      description: 'Hex accent used in the OTP email. Null clears it.',
    },
  },
};

export function registerClientsRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: ClientsRouteDependencies,
): void {
  app.get(
    '/v1/clients/me',
    {
      preHandler: deps.authenticate('client:read'),
      schema: {
        tags: ['Clients'],
        summary: 'Get the authenticated client',
        description: 'Returns the tenant profile and email branding for the API key owner.',
        security: BEARER_SECURITY,
        response: {
          200: clientProfileResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);
      return deps.getClient(client.clientId);
    },
  );

  app.patch(
    '/v1/clients/me',
    {
      preHandler: deps.authenticate('client:write'),
      schema: {
        tags: ['Clients'],
        summary: 'Update tenant branding',
        description:
          'Updates the display name, logo, and accent colour used in OTP emails. Omitted fields are unchanged; null clears a field.',
        security: BEARER_SECURITY,
        body: updateClientBody,
        response: {
          200: clientProfileResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);
      return deps.updateClient(client.clientId, request.body);
    },
  );
}
