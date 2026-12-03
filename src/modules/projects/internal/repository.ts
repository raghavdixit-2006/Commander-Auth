import { and, asc, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { type ProjectRow, projects } from './schema.js';

export class DuplicateProjectError extends Error {
  constructor() {
    super('A project with this name already exists');
    this.name = 'DuplicateProjectError';
  }
}

export interface NewProjectRecord {
  clientId: string;
  name: string;
  allowedOrigins: string[];
}

export interface UpdateProjectRecord {
  name?: string;
  allowedOrigins?: string[];
}

export interface ProjectsRepository {
  listByClient(clientId: string): Promise<ProjectRow[]>;
  findById(clientId: string, id: string): Promise<ProjectRow | null>;
  create(input: NewProjectRecord): Promise<ProjectRow>;
  update(clientId: string, id: string, input: UpdateProjectRecord): Promise<ProjectRow | null>;
  delete(clientId: string, id: string): Promise<boolean>;
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== 'object' || current === null) {
      return false;
    }

    const candidate = current as { code?: unknown; cause?: unknown };

    if (candidate.code === '23505') {
      return true;
    }

    current = candidate.cause;
  }

  return false;
}

export class DrizzleProjectsRepository implements ProjectsRepository {
  constructor(private readonly db: NodePgDatabase) {}

  async listByClient(clientId: string): Promise<ProjectRow[]> {
    return this.db
      .select()
      .from(projects)
      .where(eq(projects.clientId, clientId))
      .orderBy(asc(projects.createdAt));
  }

  async findById(clientId: string, id: string): Promise<ProjectRow | null> {
    const rows = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.clientId, clientId), eq(projects.id, id)))
      .limit(1);

    return rows[0] ?? null;
  }

  async create(input: NewProjectRecord): Promise<ProjectRow> {
    try {
      const rows = await this.db.insert(projects).values(input).returning();
      const row = rows[0];

      if (!row) {
        throw new Error('Insert into projects returned no rows');
      }

      return row;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateProjectError();
      }
      throw error;
    }
  }

  async update(
    clientId: string,
    id: string,
    input: UpdateProjectRecord,
  ): Promise<ProjectRow | null> {
    const rows = await this.db
      .update(projects)
      .set({ ...input, updatedAt: new Date() })
      .where(and(eq(projects.clientId, clientId), eq(projects.id, id)))
      .returning();

    return rows[0] ?? null;
  }

  async delete(clientId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(projects)
      .where(and(eq(projects.clientId, clientId), eq(projects.id, id)))
      .returning({ id: projects.id });

    return rows.length > 0;
  }
}
