import type { FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

/**
 * The full set of scopes an API key may hold. Kept in `platform/` because it is
 * a contract shared by the auth module (which issues them) and every module
 * that enforces them.
 */
export const API_SCOPES = [
  'otp:write',
  'otp:read',
  'usage:read',
  'keys:manage',
  'client:read',
  'client:write',
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export function isApiScope(value: string): value is ApiScope {
  return (API_SCOPES as readonly string[]).includes(value);
}

/** The authenticated caller attached to a request by the auth guard. */
export interface AuthenticatedClient {
  clientId: string;
  apiKeyId: string;
  scopes: readonly ApiScope[];
}

/**
 * A preHandler factory. Implemented by the auth module, consumed by route
 * modules, and typed here so neither has to import the other.
 */
export type AuthGuard = (requiredScope?: ApiScope) => (request: FastifyRequest) => Promise<void>;

export function requireClient(request: FastifyRequest): AuthenticatedClient {
  if (!request.client) {
    throw new AppError({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  }

  return request.client;
}

declare module 'fastify' {
  interface FastifyRequest {
    client?: AuthenticatedClient;
  }
}
