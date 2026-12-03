import type { FastifyBaseLogger } from 'fastify';
import { requireSession, type SessionGuard } from '../../../platform/auth-context.js';
import { AppError } from '../../../platform/errors.js';
import type { AppInstance } from '../../../platform/fastify.js';
import { COOKIE_SECURITY, errorResponses } from '../../../platform/openapi.js';
import { clearSessionCookie, readSessionToken, sessionCookie } from './cookies.js';
import type { AccountsService, ConsoleView, OrganizationWithRole, SignedIn } from './service.js';

export interface AccountsRouteDependencies {
  service: AccountsService;
  requireSession: SessionGuard;
  sessionTtlDays: number;
  cookieSecure: boolean;
  signupEnabled: boolean;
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

export function registerAccountsRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: AccountsRouteDependencies,
): void {
  const cookieMaxAge = deps.sessionTtlDays * 86_400;

  app.post(
    '/v1/console/auth/signup',
    {
      schema: {
        tags: ['Console'],
        summary: 'Create an account and organization',
        description:
          'Creates a user, an organization owned by that user, and a starter project. Signs the browser in.',
        body: signupBody,
        response: { 201: consoleResponse, ...errorResponses() },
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

      const result = await deps.service.signup(body, {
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
