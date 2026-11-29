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

/** A person's role inside one organization. */
export const MEMBERSHIP_ROLES = ['OWNER', 'ADMIN', 'MEMBER'] as const;

export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export function isMembershipRole(value: string): value is MembershipRole {
  return (MEMBERSHIP_ROLES as readonly string[]).includes(value);
}

/**
 * What a browser session is allowed to do. Owners and admins manage the
 * organization; members can send codes and read data, but not issue keys or
 * change branding.
 */
export function scopesForRole(role: MembershipRole): readonly ApiScope[] {
  if (role === 'MEMBER') {
    return ['otp:write', 'otp:read', 'usage:read', 'client:read'];
  }

  return API_SCOPES;
}

/** The authenticated caller attached to a request by the auth guard. */
export interface AuthenticatedClient {
  clientId: string;
  /** Present only when the caller used an API key. */
  apiKeyId?: string;
  scopes: readonly ApiScope[];
  /** How the caller proved identity. */
  kind?: 'api_key' | 'session';
  /** Present only for a browser session. */
  userId?: string;
  role?: MembershipRole;
}

/** A browser session resolved from its cookie. */
export interface SessionIdentity {
  sessionId: string;
  userId: string;
  clientId: string;
  role: MembershipRole;
}

/**
 * Turns a raw cookie value into a session, or `null` when the token is
 * unknown, expired, revoked, or points at an organization the user has left.
 */
export type SessionResolver = (token: string) => Promise<SessionIdentity | null>;

/**
 * A preHandler factory. Implemented by the auth module, consumed by route
 * modules, and typed here so neither has to import the other.
 */
export type AuthGuard = (requiredScope?: ApiScope) => (request: FastifyRequest) => Promise<void>;

/** Requires a browser session. API keys are rejected on these routes. */
export type SessionGuard = (request: FastifyRequest) => Promise<void>;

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

export function requireSession(request: FastifyRequest): SessionIdentity {
  if (!request.session) {
    throw new AppError({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Sign in to the console to continue.',
    });
  }

  return request.session;
}

declare module 'fastify' {
  interface FastifyRequest {
    client?: AuthenticatedClient;
    session?: SessionIdentity;
  }
}
