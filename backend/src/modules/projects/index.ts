import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyBaseLogger } from 'fastify';
import type { AuthGuard } from '../../platform/auth-context.js';
import type { AppInstance } from '../../platform/fastify.js';
import { DrizzleProjectsRepository } from './internal/repository.js';
import { registerProjectsRoutes } from './internal/routes.js';
import { ProjectsService } from './internal/service.js';

/**
 * Public interface of the projects module.
 *
 * Projects group API keys and allowed browser origins. The module never reads
 * the clients or app_auth schemas; it only stores the owning `client_id` value.
 */
export interface ProjectsModule {
  service: ProjectsService;
  registerRoutes<L extends FastifyBaseLogger>(
    app: AppInstance<L>,
    deps: { authenticate: AuthGuard },
  ): void;
}

export function createProjectsModule(db: NodePgDatabase): ProjectsModule {
  const repository = new DrizzleProjectsRepository(db);
  const service = new ProjectsService(repository);

  return {
    service,
    registerRoutes(app, deps) {
      registerProjectsRoutes(app, { authenticate: deps.authenticate, service });
    },
  };
}

export type { CreateProjectInput, ProjectView, UpdateProjectInput } from './internal/service.js';
