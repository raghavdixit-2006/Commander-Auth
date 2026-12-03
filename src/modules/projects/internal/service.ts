import { z } from 'zod';
import { AppError } from '../../../platform/errors.js';
import type { ProjectsRepository } from './repository.js';
import { DuplicateProjectError } from './repository.js';
import type { ProjectRow } from './schema.js';

export interface ProjectView {
  id: string;
  name: string;
  allowedOrigins: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * An origin is scheme + host + optional port. No path, query, credentials, or
 * fragment: a browser's `Origin` header never contains those.
 */
function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);

    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return false;
    }

    if (url.username.length > 0 || url.password.length > 0) {
      return false;
    }

    return url.pathname === '/' && url.search.length === 0 && url.hash.length === 0;
  } catch {
    return false;
  }
}

export const projectNameSchema = z.string().trim().min(1, 'Enter a project name').max(80);

export const originSchema = z
  .string()
  .trim()
  .max(255)
  .refine(
    isOrigin,
    'Use an origin such as https://app.example.com (no path, query, or trailing slash after the host)',
  );

export const createProjectInputSchema = z.object({
  name: projectNameSchema,
  allowedOrigins: z.array(originSchema).max(20).default([]),
});

export const updateProjectInputSchema = z
  .object({
    name: projectNameSchema.optional(),
    allowedOrigins: z.array(originSchema).max(20).optional(),
  })
  .refine(
    (value) => value.name !== undefined || value.allowedOrigins !== undefined,
    'Send at least one field to update',
  );

export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectInputSchema>;

function validationError(error: z.ZodError): AppError {
  return new AppError({
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Some fields need attention.',
    errors: error.issues.map((issue) => ({
      path: issue.path.join('.') || '(body)',
      message: issue.message,
    })),
  });
}

function toView(row: ProjectRow): ProjectView {
  return {
    id: row.id,
    name: row.name,
    allowedOrigins: row.allowedOrigins,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class ProjectsService {
  constructor(private readonly repository: ProjectsRepository) {}

  async list(clientId: string): Promise<ProjectView[]> {
    const rows = await this.repository.listByClient(clientId);
    return rows.map(toView);
  }

  async create(clientId: string, input: CreateProjectInput): Promise<ProjectView> {
    const parsed = createProjectInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    try {
      const row = await this.repository.create({
        clientId,
        name: parsed.data.name,
        allowedOrigins: dedupe(parsed.data.allowedOrigins),
      });

      return toView(row);
    } catch (error) {
      if (error instanceof DuplicateProjectError) {
        throw new AppError({
          status: 409,
          code: 'PROJECT_ALREADY_EXISTS',
          message: 'A project with this name already exists.',
        });
      }
      throw error;
    }
  }

  async update(clientId: string, id: string, input: UpdateProjectInput): Promise<ProjectView> {
    const parsed = updateProjectInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    try {
      const row = await this.repository.update(clientId, id, {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.allowedOrigins !== undefined
          ? { allowedOrigins: dedupe(parsed.data.allowedOrigins) }
          : {}),
      });

      if (!row) {
        throw notFound();
      }

      return toView(row);
    } catch (error) {
      if (error instanceof DuplicateProjectError) {
        throw new AppError({
          status: 409,
          code: 'PROJECT_ALREADY_EXISTS',
          message: 'A project with this name already exists.',
        });
      }
      throw error;
    }
  }

  async remove(clientId: string, id: string): Promise<void> {
    const deleted = await this.repository.delete(clientId, id);

    if (!deleted) {
      throw notFound();
    }
  }

  async exists(clientId: string, id: string): Promise<boolean> {
    return (await this.repository.findById(clientId, id)) !== null;
  }

  /**
   * Every new organization gets one project so the console is usable straight
   * after sign-up. A duplicate name means one already exists, which is fine.
   */
  async createDefault(clientId: string): Promise<void> {
    try {
      await this.repository.create({ clientId, name: 'Default', allowedOrigins: [] });
    } catch (error) {
      if (error instanceof DuplicateProjectError) {
        return;
      }
      throw error;
    }
  }
}

function dedupe(origins: string[]): string[] {
  return [...new Set(origins)];
}

function notFound(): AppError {
  return new AppError({
    status: 404,
    code: 'PROJECT_NOT_FOUND',
    message: 'Project not found.',
  });
}
