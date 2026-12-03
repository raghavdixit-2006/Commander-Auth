import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger } from 'fastify';
import type { AuthGuard } from '../../platform/auth-context.js';
import type { AppInstance } from '../../platform/fastify.js';
import { createAuthenticator, type SessionCredentials } from './internal/guard.js';
import { DrizzleApiKeysRepository } from './internal/repository.js';
import { registerAuthRoutes } from './internal/routes.js';
import { AuthService, type ClientStatus } from './internal/service.js';

/**
 * Public interface of the auth module.
 *
 * Key issuance and validation both live behind this factory. Nothing outside
 * `modules/auth/` touches the `app_auth` schema or the pepper directly.
 */
export interface CreateAuthModuleOptions {
  db: NodePgDatabase;
  pepper: string;
  pepperVersion: number;
  /**
   * Supplied by the composition root so auth can refuse suspended tenants
   * without reading the clients schema itself. Optional only so one-off
   * scripts can issue keys without wiring tenant lookup; validation fails
   * loudly if it is missing.
   */
  getClientStatus?: (clientId: string) => Promise<ClientStatus | null>;
  /**
   * Optional browser-session credential. When supplied, tenant routes accept
   * either an API key or a signed-in console user.
   */
  session?: SessionCredentials;
  /** Confirms a project belongs to the caller before a key is attached to it. */
  projectExists?: (clientId: string, projectId: string) => Promise<boolean>;
  /** Exact browser origins allowed to send session-authenticated writes. */
  trustedOrigins?: readonly string[];
  onError?: (error: unknown, context: string) => void;
  now?: () => Date;
}

export interface AuthModule {
  service: AuthService;
  /** PreHandler factory used by route modules: `authenticate('client:read')`. */
  authenticate: AuthGuard;
  /** Key management routes for the tenant dashboard. */
  registerRoutes<L extends FastifyBaseLogger>(
    app: AppInstance<L>,
    deps: { authenticate: AuthGuard },
  ): void;
}

export function createAuthModule(options: CreateAuthModuleOptions): AuthModule {
  const repository = new DrizzleApiKeysRepository(options.db);

  const service = new AuthService({
    repository,
    pepper: options.pepper,
    pepperVersion: options.pepperVersion,
    ...(options.getClientStatus !== undefined ? { getClientStatus: options.getClientStatus } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });

  return {
    service,
    authenticate: createAuthenticator(service, options.session, options.trustedOrigins ?? []),
    registerRoutes(app, deps) {
      registerAuthRoutes(app, {
        authenticate: deps.authenticate,
        service,
        ...(options.projectExists !== undefined ? { projectExists: options.projectExists } : {}),
      });
    },
  };
}

export type { ApiKeyEnvironment } from './internal/keys.js';
export type {
  ApiKeySummary,
  ClientStatus,
  CreateApiKeyInput,
  CreatedApiKey,
} from './internal/service.js';
