import type { FastifyRequest } from 'fastify';
import {
  type AuthenticatedClient,
  type AuthGuard,
  type SessionResolver,
  scopesForRole,
} from '../../../platform/auth-context.js';
import { assertTrustedOrigin } from '../../../platform/csrf.js';
import { AppError } from '../../../platform/errors.js';

const BEARER_PATTERN = /^Bearer\s+(.+)$/i;

/** Anything that can resolve a raw key to a client. `AuthService` satisfies it. */
export interface ApiKeyValidator {
  validate(rawKey: string): Promise<AuthenticatedClient>;
}

/**
 * Optional second credential: a browser session cookie. When present, the
 * same route accepts either an API key or a signed-in console user.
 */
export interface SessionCredentials {
  resolveSession: SessionResolver;
  readSessionToken: (request: FastifyRequest) => string | null;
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

function unauthorized(message = 'A valid API key is required.'): AppError {
  return new AppError({
    status: 401,
    code: 'UNAUTHORIZED',
    message,
  });
}

export function createAuthenticator(
  validator: ApiKeyValidator,
  session?: SessionCredentials,
  trustedOrigins: readonly string[] = [],
): AuthGuard {
  return (requiredScope) => async (request: FastifyRequest) => {
    const raw = extractApiKey(request);

    if (raw) {
      const client = await validator.validate(raw);

      if (requiredScope && !client.scopes.includes(requiredScope)) {
        throw insufficientScope(requiredScope);
      }

      request.client = client;
      return;
    }

    if (session) {
      const token = session.readSessionToken(request);
      const identity = token ? await session.resolveSession(token) : null;

      if (identity) {
        // Cookie-authenticated writes need CSRF protection. API keys do not:
        // a browser never attaches them automatically.
        assertTrustedOrigin(request, trustedOrigins);

        const scopes = scopesForRole(identity.role);

        if (requiredScope && !scopes.includes(requiredScope)) {
          throw insufficientScope(requiredScope);
        }

        request.session = identity;
        request.client = {
          clientId: identity.clientId,
          scopes,
          kind: 'session',
          userId: identity.userId,
          role: identity.role,
        };

        return;
      }
    }

    throw unauthorized(
      session ? 'A valid API key or console session is required.' : 'A valid API key is required.',
    );
  };
}

function insufficientScope(scope: string): AppError {
  return new AppError({
    status: 403,
    code: 'INSUFFICIENT_SCOPE',
    message: `This API key does not have the "${scope}" scope.`,
  });
}
