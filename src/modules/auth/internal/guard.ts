import type { FastifyRequest } from 'fastify';
import type { AuthenticatedClient, AuthGuard } from '../../../platform/auth-context.js';
import { AppError } from '../../../platform/errors.js';

const BEARER_PATTERN = /^Bearer\s+(.+)$/i;

/** Anything that can resolve a raw key to a client. `AuthService` satisfies it. */
export interface ApiKeyValidator {
  validate(rawKey: string): Promise<AuthenticatedClient>;
}

/**
 * `Authorization: Bearer <key>` is the documented form. `X-API-Key` is accepted
 * as a convenience for tools that cannot set an Authorization header.
 */
export function extractApiKey(request: FastifyRequest): string | null {
  const authorization = request.headers.authorization;

  if (typeof authorization === 'string') {
    const match = BEARER_PATTERN.exec(authorization.trim());
    const value = match?.[1]?.trim();

    if (value) {
      return value;
    }
  }

  const header = request.headers['x-api-key'];

  if (typeof header === 'string' && header.trim().length > 0) {
    return header.trim();
  }

  return null;
}

export function createAuthenticator(validator: ApiKeyValidator): AuthGuard {
  return (requiredScope) => async (request: FastifyRequest) => {
    const raw = extractApiKey(request);

    if (!raw) {
      throw new AppError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'A valid API key is required.',
      });
    }

    const client = await validator.validate(raw);

    if (requiredScope && !client.scopes.includes(requiredScope)) {
      throw new AppError({
        status: 403,
        code: 'INSUFFICIENT_SCOPE',
        message: `This API key does not have the "${requiredScope}" scope.`,
      });
    }

    request.client = client;
  };
}
