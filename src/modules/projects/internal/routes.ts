import type { FastifyBaseLogger } from 'fastify';
import { type AuthGuard, requireClient } from '../../../platform/auth-context.js';
import { AppError } from '../../../platform/errors.js';
import type { AppInstance } from '../../../platform/fastify.js';
import { BEARER_SECURITY, errorResponses } from '../../../platform/openapi.js';
import type { ProjectsService } from './service.js';

export interface ProjectsRouteDependencies {
  authenticate: AuthGuard;
  service: ProjectsService;
}

const projectResponse: Record<string, unknown> = {
  type: 'object',
  required: ['id', 'name', 'allowedOrigins', 'createdAt', 'updatedAt'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    allowedOrigins: { type: 'array', items: { type: 'string' } },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

const originItems: Record<string, unknown> = {
  type: 'array',
  items: { type: 'string', maxLength: 255 },
  maxItems: 20,
  uniqueItems: true,
  description:
    'Browser origins allowed to use this project’s keys, for example https://app.example.com.',
};

const createProjectBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['name'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    allowedOrigins: originItems,
  },
};

const updateProjectBody: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    allowedOrigins: originItems,
  },
};

const projectParams: Record<string, unknown> = {
  type: 'object',
  required: ['id'],
  properties: {
    id: { type: 'string', format: 'uuid' },
  },
};

function notFound(): AppError {
  return new AppError({
    status: 404,
    code: 'PROJECT_NOT_FOUND',
    message: 'Project not found.',
  });
}

export function registerProjectsRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: ProjectsRouteDependencies,
): void {
  app.get(
    '/v1/projects',
    {
      preHandler: deps.authenticate('client:read'),
      schema: {
        tags: ['Projects'],
        summary: 'List projects',
        description:
          'Projects belong to the caller’s organization and group API keys by environment.',
        security: BEARER_SECURITY,
        response: {
          200: {
            type: 'object',
            required: ['items'],
            properties: { items: { type: 'array', items: projectResponse } },
          },
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);
      return { items: await deps.service.list(client.clientId) };
    },
  );

  app.post(
    '/v1/projects',
    {
      preHandler: deps.authenticate('client:write'),
      schema: {
        tags: ['Projects'],
        summary: 'Create a project',
        security: BEARER_SECURITY,
        body: createProjectBody,
        response: { 201: projectResponse, ...errorResponses() },
      },
    },
    async (request, reply) => {
      const client = requireClient(request);
      const body = request.body as { name: string; allowedOrigins?: string[] };
      const project = await deps.service.create(client.clientId, {
        name: body.name,
        allowedOrigins: body.allowedOrigins ?? [],
      });

      return reply.code(201).send(project);
    },
  );

  app.patch(
    '/v1/projects/:id',
    {
      preHandler: deps.authenticate('client:write'),
      schema: {
        tags: ['Projects'],
        summary: 'Update a project',
        security: BEARER_SECURITY,
        params: projectParams,
        body: updateProjectBody,
        response: { 200: projectResponse, ...errorResponses() },
      },
    },
    async (request) => {
      const client = requireClient(request);
      const params = request.params as { id?: string };
      const body = request.body as { name?: string; allowedOrigins?: string[] };

      return deps.service.update(client.clientId, params.id ?? '', body);
    },
  );

  app.delete(
    '/v1/projects/:id',
    {
      preHandler: deps.authenticate('client:write'),
      schema: {
        tags: ['Projects'],
        summary: 'Delete a project',
        description: 'Keys issued for the project keep working until they are revoked separately.',
        security: BEARER_SECURITY,
        params: projectParams,
        response: { 204: { type: 'null' }, ...errorResponses() },
      },
    },
    async (request, reply) => {
      const client = requireClient(request);
      const params = request.params as { id?: string };

      if (!params.id) {
        throw notFound();
      }

      await deps.service.remove(client.clientId, params.id);
      return reply.code(204).send();
    },
  );
}
