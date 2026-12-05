import type { FastifyBaseLogger } from 'fastify';
import { requireSession, type SessionGuard } from '../../../platform/auth-context.js';
import { AppError } from '../../../platform/errors.js';
import type { AppInstance } from '../../../platform/fastify.js';
import { COOKIE_SECURITY, errorResponses } from '../../../platform/openapi.js';
import {
  clearOAuthStateCookie,
  clearSessionCookie,
  OAUTH_STATE_COOKIE_NAME,
  oauthStateCookie,
  readCookie,
  readSessionToken,
  sessionCookie,
} from './cookies.js';
import {
  createOAuthStateCookieValue,
  exchangeOAuthCode,
  generateOAuthAuthorization,
  OAUTH_STATE_TTL_SECONDS,
  type OAuthConfig,
  OAuthExchangeError,
  type OAuthIntent,
  parseOAuthIntent,
  parseOAuthProvider,
  resolvePublicOrigin,
  verifyOAuthStateCookieValue,
} from './oauth.js';
import type { AccountsService, ConsoleView, OrganizationWithRole, SignedIn } from './service.js';

export interface AccountsRouteDependencies {
  service: AccountsService;
  requireSession: SessionGuard;
  sessionTtlDays: number;
  cookieSecure: boolean;
  signupEnabled: boolean;
  oauth: OAuthConfig;
}

const userResponse: Record<string, unknown> = {
  type: 'object',
  required: ['id', 'name', 'email', 'createdAt'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    email: { type: 'string', format: 'email' },
    createdAt: { type: 'string', format: 'date-time' },
  },
};

const organizationResponse: Record<string, unknown> = {
  type: 'object',
  required: ['id', 'companyName', 'email', 'role'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    companyName: { type: 'string' },
    email: { type: 'string', format: 'email' },
    role: { type: 'string', enum: ['OWNER', 'ADMIN', 'MEMBER'] },
  },
};

const consoleResponse: Record<string, unknown> = {
  type: 'object',
  required: ['user', 'organization', 'role', 'organizations'],
  properties: {
    user: userResponse,
    organization: {
      type: 'object',
      nullable: true,
      required: ['id', 'companyName', 'email'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        companyName: { type: 'string' },
        email: { type: 'string', format: 'email' },
      },
    },
    role: { type: 'string', enum: ['OWNER', 'ADMIN', 'MEMBER'], nullable: true },
    organizations: { type: 'array', items: organizationResponse },
  },
};

const pendingSignupResponse: Record<string, unknown> = {
  type: 'object',
  required: [
    'status',
    'verificationId',
    'email',
    'expiresAt',
    'resendCooldownSeconds',
    'maxAttempts',
    'maxResends',
  ],
  properties: {
    status: { type: 'string', enum: ['VERIFICATION_REQUIRED'] },
    verificationId: { type: 'string', format: 'uuid' },
    email: { type: 'string', format: 'email' },
    expiresAt: { type: 'string', format: 'date-time' },
    resendCooldownSeconds: { type: 'integer', minimum: 0 },
    maxAttempts: { type: 'integer', minimum: 1 },
    maxResends: { type: 'integer', minimum: 0 },
  },
};

const signupBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'email', 'password', 'companyName'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    email: { type: 'string', format: 'email' },
    password: { type: 'string', minLength: 10, maxLength: 200 },
    companyName: { type: 'string', minLength: 1, maxLength: 200 },
  },
};

const verifySignupBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['verificationId', 'code'],
  properties: {
    verificationId: { type: 'string', format: 'uuid' },
    code: { type: 'string', minLength: 6, maxLength: 6 },
  },
};

const resendSignupBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['verificationId'],
  properties: {
    verificationId: { type: 'string', format: 'uuid' },
  },
};

const loginBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['email', 'password'],
  properties: {
    email: { type: 'string', format: 'email' },
    password: { type: 'string', minLength: 1, maxLength: 200 },
  },
};

const createOrganizationBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['companyName'],
  properties: {
    companyName: { type: 'string', minLength: 1, maxLength: 200 },
  },
};

const organizationParams: Record<string, unknown> = {
  type: 'object',
  required: ['id'],
  properties: {
    id: { type: 'string', format: 'uuid' },
  },
};

const oauthProviderParams: Record<string, unknown> = {
  type: 'object',
  required: ['provider'],
  properties: {
    provider: { type: 'string' },
  },
};

function toConsoleBody(result: SignedIn | ConsoleView): ConsoleView {
  return {
    user: result.user,
    organization: result.organization,
    role: result.role,
    organizations: result.organizations,
  };
}

function signupDisabled(): AppError {
  return new AppError({
    status: 403,
    code: 'SIGNUP_DISABLED',
    message: 'Sign-up is disabled on this server.',
  });
}

function providerNotFound(): AppError {
  return new AppError({
    status: 404,
    code: 'NOT_FOUND',
    message: 'Unsupported sign-in provider.',
  });
}

function oauthErrorRedirect(origin: string, intent: OAuthIntent, message: string): string {
  const path = intent === 'signup' ? '/signup' : '/login';
  const params = new URLSearchParams({ oauth_error: message });
  return `${origin}${path}?${params.toString()}`;
}

export function registerAccountsRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: AccountsRouteDependencies,
): void {
  const cookieMaxAge = deps.sessionTtlDays * 86_400;

  app.get(
    '/v1/console/auth/providers',
    {
      schema: {
        tags: ['Console'],
        summary: 'Read configured console sign-in providers',
        response: {
          200: {
            type: 'object',
            required: ['google', 'github', 'signupEnabled'],
            properties: {
              google: { type: 'boolean' },
              github: { type: 'boolean' },
              signupEnabled: { type: 'boolean' },
            },
          },
          ...errorResponses(),
        },
      },
    },
    async () => ({
      google: Boolean(deps.oauth.google),
      github: Boolean(deps.oauth.github),
      signupEnabled: deps.signupEnabled,
    }),
  );

  app.post(
    '/v1/console/auth/signup',
    {
      schema: {
        tags: ['Console'],
        summary: 'Start account registration with email OTP verification',
        description:
          'Validates registration details and emails a 6-digit verification code to confirm ownership before creating the account.',
        body: signupBody,
        response: { 202: pendingSignupResponse, ...errorResponses() },
      },
    },
    async (request, reply) => {
      if (!deps.signupEnabled) {
        throw signupDisabled();
      }

      const body = request.body as {
        name: string;
        email: string;
        password: string;
        companyName: string;
      };

      const challenge = await deps.service.signup(body, {
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
      });

      return reply.code(202).send(challenge);
    },
  );

  app.post(
    '/v1/console/auth/signup/verify',
    {
      schema: {
        tags: ['Console'],
        summary: 'Verify email OTP and complete registration',
        description:
          'Verifies the 6-digit code sent during sign-up, creates the user, organization, and starter project, and sets the session cookie.',
        body: verifySignupBody,
        response: { 201: consoleResponse, ...errorResponses() },
      },
    },
    async (request, reply) => {
      if (!deps.signupEnabled) {
        throw signupDisabled();
      }

      const body = request.body as { verificationId: string; code: string };
      const result = await deps.service.verifySignup(body, {
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
      });

      return reply
        .code(201)
        .header('set-cookie', sessionCookie(result.token, cookieMaxAge, deps.cookieSecure))
        .send(toConsoleBody(result));
    },
  );

  app.post(
    '/v1/console/auth/signup/resend',
    {
      schema: {
        tags: ['Console'],
        summary: 'Resend the email OTP for a pending registration',
        body: resendSignupBody,
        response: { 200: pendingSignupResponse, ...errorResponses() },
      },
    },
    async (request) => {
      if (!deps.signupEnabled) {
        throw signupDisabled();
      }

      const body = request.body as { verificationId: string };
      return deps.service.resendSignup(body, {
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
      });
    },
  );

  app.get(
    '/v1/console/auth/oauth/:provider',
    {
      schema: {
        tags: ['Console'],
        summary: 'Start Google or GitHub OAuth sign-in',
        params: oauthProviderParams,
      },
    },
    async (request, reply) => {
      const params = request.params as { provider?: string };
      const query = request.query as { intent?: string };
      const provider = parseOAuthProvider(params.provider ?? '');

      if (!provider) {
        throw providerNotFound();
      }

      const intent = parseOAuthIntent(query.intent);
      const origin = resolvePublicOrigin(request, {
        ...(deps.oauth.publicUrl !== undefined ? { publicUrl: deps.oauth.publicUrl } : {}),
        ...(deps.oauth.trustedOrigins !== undefined
          ? { trustedOrigins: deps.oauth.trustedOrigins }
          : {}),
      });

      const credentials = provider === 'google' ? deps.oauth.google : deps.oauth.github;

      if (!credentials) {
        const label = provider === 'google' ? 'Google' : 'GitHub';
        return reply
          .code(302)
          .header(
            'location',
            oauthErrorRedirect(origin, intent, `${label} sign-in is not configured yet.`),
          )
          .send();
      }

      const redirectUri = `${origin}/v1/console/auth/oauth/${provider}/callback`;
      const { authorizeUrl, state, codeVerifier } = generateOAuthAuthorization({
        provider,
        credentials,
        redirectUri,
      });

      const cookieValue = createOAuthStateCookieValue(
        { provider, state, codeVerifier, intent, redirectUri },
        deps.oauth.stateSecret,
      );

      return reply
        .code(302)
        .header(
          'set-cookie',
          oauthStateCookie(cookieValue, OAUTH_STATE_TTL_SECONDS, deps.cookieSecure),
        )
        .header('location', authorizeUrl)
        .send();
    },
  );

  app.get(
    '/v1/console/auth/oauth/:provider/callback',
    {
      schema: {
        tags: ['Console'],
        summary: 'Handle Google or GitHub OAuth callback',
        params: oauthProviderParams,
      },
    },
    async (request, reply) => {
      const params = request.params as { provider?: string };
      const query = request.query as {
        code?: string;
        state?: string;
        error?: string;
      };
      const provider = parseOAuthProvider(params.provider ?? '');

      if (!provider) {
        throw providerNotFound();
      }

      const rawStateCookie = readCookie(request, OAUTH_STATE_COOKIE_NAME);
      const verifiedState = verifyOAuthStateCookieValue(
        rawStateCookie,
        provider,
        query.state ?? '',
        deps.oauth.stateSecret,
      );

      const fallbackOrigin = resolvePublicOrigin(request, {
        ...(deps.oauth.publicUrl !== undefined ? { publicUrl: deps.oauth.publicUrl } : {}),
        ...(deps.oauth.trustedOrigins !== undefined
          ? { trustedOrigins: deps.oauth.trustedOrigins }
          : {}),
      });

      const origin = verifiedState ? new URL(verifiedState.redirectUri).origin : fallbackOrigin;
      const intent: OAuthIntent = verifiedState?.intent ?? 'login';
      const clearState = clearOAuthStateCookie(deps.cookieSecure);

      if (query.error) {
        const message =
          query.error === 'access_denied'
            ? 'Sign-in was cancelled.'
            : 'Could not complete external sign-in. Try again.';
        return reply
          .code(302)
          .header('set-cookie', clearState)
          .header('location', oauthErrorRedirect(origin, intent, message))
          .send();
      }

      if (!verifiedState || !query.code) {
        return reply
          .code(302)
          .header('set-cookie', clearState)
          .header(
            'location',
            oauthErrorRedirect(origin, intent, 'Your sign-in session expired. Try again.'),
          )
          .send();
      }

      const credentials = provider === 'google' ? deps.oauth.google : deps.oauth.github;

      if (!credentials) {
        return reply
          .code(302)
          .header('set-cookie', clearState)
          .header(
            'location',
            oauthErrorRedirect(origin, intent, 'This sign-in provider is not configured.'),
          )
          .send();
      }

      try {
        const profile = await exchangeOAuthCode({
          provider,
          credentials,
          code: query.code,
          redirectUri: verifiedState.redirectUri,
          codeVerifier: verifiedState.codeVerifier,
          ...(deps.oauth.fetchImpl !== undefined ? { fetchImpl: deps.oauth.fetchImpl } : {}),
        });

        const signedIn = await deps.service.authenticateOAuth(
          profile,
          {
            ip: request.ip,
            userAgent: request.headers['user-agent'] ?? null,
          },
          { signupEnabled: deps.signupEnabled },
        );

        return reply
          .code(302)
          .header('set-cookie', [
            clearState,
            sessionCookie(signedIn.token, cookieMaxAge, deps.cookieSecure),
          ])
          .header('location', `${origin}/dashboard/`)
          .send();
      } catch (error) {
        const message =
          error instanceof OAuthExchangeError || error instanceof AppError
            ? error.message
            : 'Could not complete sign-in right now. Try again.';

        return reply
          .code(302)
          .header('set-cookie', clearState)
          .header('location', oauthErrorRedirect(origin, intent, message))
          .send();
      }
    },
  );

  app.post(
    '/v1/console/auth/login',
    {
      schema: {
        tags: ['Console'],
        summary: 'Sign in to the console',
        description: 'Checks the email and password, then sets an httpOnly session cookie.',
        body: loginBody,
        response: { 200: consoleResponse, ...errorResponses() },
      },
    },
    async (request, reply) => {
      const body = request.body as { email: string; password: string };
      const result = await deps.service.login(body, {
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
      });

      return reply
        .header('set-cookie', sessionCookie(result.token, cookieMaxAge, deps.cookieSecure))
        .send(toConsoleBody(result));
    },
  );

  app.post(
    '/v1/console/auth/logout',
    {
      schema: {
        tags: ['Console'],
        summary: 'Sign out of the console',
        description:
          'Deletes the session and clears the cookie. Safe to call when already signed out.',
        response: { 204: { type: 'null' }, ...errorResponses() },
      },
    },
    async (request, reply) => {
      const token = readSessionToken(request);

      if (token) {
        await deps.service.logout(token);
      }

      return reply.code(204).header('set-cookie', clearSessionCookie(deps.cookieSecure)).send();
    },
  );

  app.get(
    '/v1/console/me',
    {
      preHandler: deps.requireSession,
      schema: {
        tags: ['Console'],
        summary: 'Read the signed-in user and organizations',
        security: COOKIE_SECURITY,
        response: { 200: consoleResponse, ...errorResponses() },
      },
    },
    async (request) => {
      const session = requireSession(request);
      return deps.service.view(session);
    },
  );

  app.get(
    '/v1/console/organizations',
    {
      preHandler: deps.requireSession,
      schema: {
        tags: ['Console'],
        summary: 'List the organizations this user belongs to',
        security: COOKIE_SECURITY,
        response: {
          200: {
            type: 'object',
            required: ['organizations'],
            properties: { organizations: { type: 'array', items: organizationResponse } },
          },
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const session = requireSession(request);
      const organizations: OrganizationWithRole[] = await deps.service.listOrganizations(
        session.userId,
      );

      return { organizations };
    },
  );

  app.post(
    '/v1/console/organizations',
    {
      preHandler: deps.requireSession,
      schema: {
        tags: ['Console'],
        summary: 'Create an organization',
        description: 'The signed-in user becomes its owner, and the session switches to it.',
        security: COOKIE_SECURITY,
        body: createOrganizationBody,
        response: {
          201: {
            type: 'object',
            required: ['organization', 'organizations'],
            properties: {
              organization: organizationResponse,
              organizations: { type: 'array', items: organizationResponse },
            },
          },
          ...errorResponses(),
        },
      },
    },
    async (request, reply) => {
      const session = requireSession(request);
      const body = request.body as { companyName: string };
      const result = await deps.service.createOrganization(session, body);

      return reply.code(201).send(result);
    },
  );

  app.post(
    '/v1/console/organizations/:id/switch',
    {
      preHandler: deps.requireSession,
      schema: {
        tags: ['Console'],
        summary: 'Switch the active organization',
        description:
          'The switch is stored on the session, so it applies to every tab in this browser.',
        security: COOKIE_SECURITY,
        params: organizationParams,
        response: { 204: { type: 'null' }, ...errorResponses() },
      },
    },
    async (request, reply) => {
      const session = requireSession(request);
      const params = request.params as { id?: string };
      await deps.service.switchOrganization(session, params.id ?? '');
      return reply.code(204).send();
    },
  );
}
