import type { FastifyBaseLogger } from 'fastify';
import {
  API_SCOPES,
  type ApiScope,
  type AuthGuard,
  requireClient,
} from '../../../platform/auth-context.js';
import { AppError } from '../../../platform/errors.js';
import type { AppInstance } from '../../../platform/fastify.js';
import { BEARER_SECURITY, errorResponses } from '../../../platform/openapi.js';
import type { ApiKeyEnvironment } from './keys.js';
import type { ApiKeySummary, CreateApiKeyInput, CreatedApiKey } from './service.js';

/** Narrow surface the routes need. `AuthService` implements it. */
export interface AuthApi {
  listApiKeys(clientId: string): Promise<ApiKeySummary[]>;
  createApiKey(input: CreateApiKeyInput): Promise<CreatedApiKey>;
  revokeApiKey(id: string, clientId: string): Promise<ApiKeySummary | null>;
}

export interface AuthRouteDependencies {
  authenticate: AuthGuard;
  service: AuthApi;
  /** Confirms a project belongs to the caller's organization before a key is attached to it. */
  projectExists?: (clientId: string, projectId: string) => Promise<boolean>;
}

interface CreateApiKeyBody {
  label?: string;
  projectId?: string;
  environment?: ApiKeyEnvironment;
  scopes?: ApiScope[];
  expiresAt?: string;
}

const apiKeySummaryResponse: Record<string, unknown> = {
  type: 'object',
  required: [
    'id',
    'projectId',
    'publicIdentifier',
    'environment',
    'label',
    'scopes',
    'expiresAt',
    'lastUsedAt',
    'revokedAt',
    'createdAt',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    projectId: { type: 'string', format: 'uuid', nullable: true },
    publicIdentifier: { type: 'string' },
    environment: { type: 'string', enum: ['live', 'test'] },
    label: { type: 'string', nullable: true },
    scopes: { type: 'array', items: { type: 'string', enum: [...API_SCOPES] } },
    expiresAt: { type: 'string', format: 'date-time', nullable: true },
    lastUsedAt: { type: 'string', format: 'date-time', nullable: true },
    revokedAt: { type: 'string', format: 'date-time', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
  },
};

const createdApiKeyResponse: Record<string, unknown> = {
  ...apiKeySummaryResponse,
  required: [...(apiKeySummaryResponse.required as string[]), 'key'],
  properties: {
    ...(apiKeySummaryResponse.properties as Record<string, unknown>),
    key: {
      type: 'string',
      description: 'The full key. Returned once at creation and never stored.',
    },
  },
};

const apiKeyListResponse: Record<string, unknown> = {
  type: 'object',
  required: ['items', 'caller'],
  properties: {
    items: { type: 'array', items: apiKeySummaryResponse },
    caller: {
      type: 'object',
      required: ['keyId', 'scopes'],
      description: 'The calling key. A management UI uses these scopes to limit what it can grant.',
      properties: {
        keyId: { type: 'string', format: 'uuid', nullable: true },
        scopes: { type: 'array', items: { type: 'string', enum: [...API_SCOPES] } },
      },
    },
  },
};

const createApiKeyBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    label: {
      type: 'string',
      minLength: 1,
      maxLength: 100,
      description: 'Human-readable name, for example "Production server".',
    },
    projectId: {
      type: 'string',
      format: 'uuid',
      description: 'Optional project that owns this key. Must belong to the caller’s organization.',
    },
    environment: {
      type: 'string',
      enum: ['live', 'test'],
      default: 'live',
    },
    scopes: {
      type: 'array',
      items: { type: 'string', enum: [...API_SCOPES] },
      minItems: 1,
      uniqueItems: true,
      description:
        'Defaults to the calling key’s scopes. Requested scopes must be a subset of them.',
    },
    expiresAt: {
      type: 'string',
      format: 'date-time',
      description: 'Optional expiry. Must be in the future.',
    },
  },
};

const apiKeyParams: Record<string, unknown> = {
  type: 'object',
  required: ['id'],
  properties: {
    id: { type: 'string', format: 'uuid' },
  },
};

function insufficientScopes(ungrantable: ApiScope[]): AppError {
  return new AppError({
    status: 403,
    code: 'INSUFFICIENT_SCOPE',
    message: `Cannot grant scopes the calling key does not hold: ${ungrantable.join(', ')}.`,
  });
}

export function registerAuthRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: AuthRouteDependencies,
): void {
  app.get(
    '/v1/api-keys',
    {
      preHandler: deps.authenticate('keys:manage'),
      schema: {
        tags: ['API keys'],
        summary: 'List API keys',
        description:
          'Returns the tenant’s keys, including revoked and expired ones. Secrets are never returned.',
        security: BEARER_SECURITY,
        response: {
          200: apiKeyListResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);
      const items = await deps.service.listApiKeys(client.clientId);

      return {
        items,
        caller: { keyId: client.apiKeyId ?? null, scopes: [...client.scopes] },
      };
    },
  );

  app.post(
    '/v1/api-keys',
    {
      preHandler: deps.authenticate('keys:manage'),
      schema: {
        tags: ['API keys'],
        summary: 'Create an API key',
        description:
          'Issues a new key for the tenant. The full secret is returned once; only its keyed hash is stored.',
        security: BEARER_SECURITY,
        body: createApiKeyBody,
        response: {
          201: createdApiKeyResponse,
          ...errorResponses(),
        },
      },
    },
    async (request, reply) => {
      const client = requireClient(request);
      const body = request.body as CreateApiKeyBody;
      const requested = body.scopes ?? [...client.scopes];
      const ungrantable = requested.filter((scope) => !client.scopes.includes(scope));

      if (ungrantable.length > 0) {
        throw insufficientScopes(ungrantable);
      }

      if (body.projectId !== undefined && deps.projectExists) {
        const allowed = await deps.projectExists(client.clientId, body.projectId);

        if (!allowed) {
          throw new AppError({
            status: 404,
            code: 'PROJECT_NOT_FOUND',
            message: 'Project not found.',
          });
        }
      }

      let expiresAt: Date | null = null;

      if (body.expiresAt !== undefined) {
        expiresAt = new Date(body.expiresAt);

        if (expiresAt.getTime() <= Date.now()) {
          throw new AppError({
            status: 400,
            code: 'VALIDATION_ERROR',
            message: '`expiresAt` must be in the future.',
          });
        }
      }

      const created = await deps.service.createApiKey({
        clientId: client.clientId,
        ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
        ...(body.label !== undefined ? { label: body.label } : {}),
        scopes: requested,
        ...(body.environment !== undefined ? { environment: body.environment } : {}),
        expiresAt,
      });

      return reply.code(201).send(created);
    },
  );

  app.delete(
    '/v1/api-keys/:id',
    {
      preHandler: deps.authenticate('keys:manage'),
      schema: {
        tags: ['API keys'],
        summary: 'Revoke an API key',
        description:
          'Revokes a key owned by the tenant. Unknown ids and keys owned by another tenant both return 404.',
        security: BEARER_SECURITY,
        params: apiKeyParams,
        response: {
          200: apiKeySummaryResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);
      const params = request.params as { id?: string };
      const revoked = await deps.service.revokeApiKey(params.id ?? '', client.clientId);

      if (!revoked) {
        throw new AppError({
          status: 404,
          code: 'API_KEY_NOT_FOUND',
          message: 'API key not found.',
        });
      }

      return revoked;
    },
  );
}
