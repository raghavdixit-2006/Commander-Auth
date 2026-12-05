import { randomBytes } from 'node:crypto';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import {
  type MembershipRole,
  type SessionGuard,
  type SessionResolver,
  scopesForRole,
} from '../../platform/auth-context.js';
import { assertTrustedOrigin } from '../../platform/csrf.js';
import { normalizeEmail } from '../../platform/email.js';
import { AppError } from '../../platform/errors.js';
import type { AppInstance } from '../../platform/fastify.js';
import { readSessionToken } from './internal/cookies.js';
import type { OAuthConfig } from './internal/oauth.js';
import { hashPassword } from './internal/password.js';
import { RedisAuthRateLimiter } from './internal/rate-limit.js';
import { DrizzleAccountsRepository, DuplicateUserError } from './internal/repository.js';
import { registerAccountsRoutes } from './internal/routes.js';
import type { UserRow } from './internal/schema.js';
import { AccountsService, type AccountsServiceOptions } from './internal/service.js';

export interface CreateAccountsModuleOptions {
  db: NodePgDatabase;
  sessionTtlDays: number;
  cookieSecure: boolean;
  signupEnabled: boolean;
  organizations: AccountsServiceOptions['organizations'];
  projects: AccountsServiceOptions['projects'];
  otp?: AccountsServiceOptions['otp'];
  oauth?: OAuthConfig;
  /** Exact browser origins allowed to send cookie-authenticated writes. */
  trustedOrigins?: readonly string[];
  /** Used for login and sign-up rate limits. Omit in tests. */
  redis?: Redis;
  rateLimit?: AccountsServiceOptions['rateLimit'];
  onError?: (error: unknown, context: string) => void;
}

export interface AccountsModule {
  service: AccountsService;
  /** Turns a raw cookie value into a session. Used by the auth guard. */
  resolveSession: SessionResolver;
  /** Reads the session cookie without a cookie plugin. */
  readSessionToken: (request: FastifyRequest) => string | null;
  /** PreHandler that requires a signed-in browser and rejects API keys. */
  requireSession: SessionGuard;
  registerRoutes<L extends FastifyBaseLogger>(app: AppInstance<L>): void;
}

function unauthorizedSession(): AppError {
  return new AppError({
    status: 401,
    code: 'UNAUTHORIZED',
    message: 'Sign in to the console to continue.',
  });
}

export function createAccountsModule(options: CreateAccountsModuleOptions): AccountsModule {
  const repository = new DrizzleAccountsRepository(options.db);
  const rateLimit =
    options.rateLimit ?? (options.redis ? new RedisAuthRateLimiter(options.redis) : undefined);

  const service = new AccountsService({
    repository,
    sessionTtlDays: options.sessionTtlDays,
    organizations: options.organizations,
    projects: options.projects,
    ...(options.otp !== undefined ? { otp: options.otp } : {}),
    ...(rateLimit !== undefined ? { rateLimit } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });

  const oauthConfig: OAuthConfig = options.oauth ?? {
    stateSecret: options.otp?.hmacSecret ?? randomBytes(32).toString('hex'),
    ...(options.trustedOrigins !== undefined ? { trustedOrigins: options.trustedOrigins } : {}),
  };

  const resolveSession: SessionResolver = async (token) => {
    const session = await service.resolve(token);

    if (!session) {
      return null;
    }

    return {
      sessionId: session.sessionId,
      userId: session.userId,
      clientId: session.clientId,
      role: session.role,
    };
  };

  const requireSession: SessionGuard = async (request) => {
    const token = readSessionToken(request);

    if (!token) {
      throw unauthorizedSession();
    }

    const session = await resolveSession(token);

    if (!session) {
      throw unauthorizedSession();
    }

    assertTrustedOrigin(request, options.trustedOrigins ?? []);

    request.session = session;
    request.client = {
      clientId: session.clientId,
      scopes: scopesForRole(session.role),
      kind: 'session',
      userId: session.userId,
      role: session.role,
    };
  };

  return {
    service,
    resolveSession,
    readSessionToken,
    requireSession,
    registerRoutes(app) {
      registerAccountsRoutes(app, {
        service,
        requireSession,
        sessionTtlDays: options.sessionTtlDays,
        cookieSecure: options.cookieSecure,
        signupEnabled: options.signupEnabled,
        oauth: oauthConfig,
      });
    },
  };
}

export interface CreateConsoleUserInput {
  email: string;
  password: string;
  name?: string;
  clientId: string;
  role: MembershipRole;
}

export interface ConsoleUser {
  id: string;
  email: string;
  name: string;
}

/** Thrown when the email already belongs to a console user. */
export class DuplicateConsoleUserError extends Error {
  constructor(email: string) {
    super(`A user with email ${email} already exists`);
    this.name = 'DuplicateConsoleUserError';
  }
}

/**
 * Creates a console user inside an existing organization. This backs the
 * `pnpm create-user` script, which gives a tenant made by `create-client` a
 * login. Self-serve signup goes through `AccountsService.signup` instead.
 */
export async function createConsoleUser(
  db: NodePgDatabase,
  input: CreateConsoleUserInput,
): Promise<ConsoleUser> {
  const repository = new DrizzleAccountsRepository(db);
  const email = input.email.trim();
  const emailNormalized = normalizeEmail(email);

  if (await repository.findUserByEmailNormalized(emailNormalized)) {
    throw new DuplicateConsoleUserError(email);
  }

  const name = input.name?.trim() || email.split('@')[0] || email;
  let user: UserRow;

  try {
    user = await repository.createUser({
      email,
      emailNormalized,
      name,
      passwordHash: await hashPassword(input.password),
      emailVerifiedAt: new Date(),
    });
  } catch (error) {
    if (error instanceof DuplicateUserError) {
      throw new DuplicateConsoleUserError(email);
    }

    throw error;
  }

  try {
    await repository.createMembership(user.id, input.clientId, input.role);
  } catch (error) {
    await repository.deleteUser(user.id).catch(() => {});
    throw error;
  }

  return { id: user.id, email: user.email, name: user.name };
}

export type { OAuthConfig, OAuthProviderCredentials, OAuthUserProfile } from './internal/oauth.js';
export type {
  ConsoleView,
  OrganizationSummary,
  OrganizationWithRole,
  PendingSignupChallenge,
  SignedIn,
  SignupOtpEmailSender,
  UserProfile,
} from './internal/service.js';
