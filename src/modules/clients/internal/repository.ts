import { eq, inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { type Client, clients } from './schema.js';

/**
 * Raised when the unique constraint on `email_normalized` rejects an insert.
 * The service translates it into a 409; the repository stays HTTP-agnostic.
 */
export class DuplicateClientError extends Error {
  constructor() {
    super('A client with this email already exists');
    this.name = 'DuplicateClientError';
  }
}

export interface NewClientRecord {
  companyName: string;
  email: string;
  emailNormalized: string;
  displayName?: string;
  logoUrl?: string;
  brandColor?: string;
}

export interface UpdateClientProfileRecord {
  displayName?: string | null;
  logoUrl?: string | null;
  brandColor?: string | null;
}

export interface ClientsRepository {
  create(input: NewClientRecord): Promise<Client>;
  findById(id: string): Promise<Client | null>;
  findByIds(ids: string[]): Promise<Client[]>;
  findByEmailNormalized(emailNormalized: string): Promise<Client | null>;
  list(): Promise<Client[]>;
  updateProfile(id: string, input: UpdateClientProfileRecord): Promise<Client | null>;
}

/**
 * Drizzle wraps driver errors in a `DrizzleQueryError`, so the Postgres
 * SQLSTATE lives on `cause` rather than on the thrown object. Walk the chain
 * instead of checking only the top level.
 */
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

export class DrizzleClientsRepository implements ClientsRepository {
  constructor(private readonly db: NodePgDatabase) {}

  async create(input: NewClientRecord): Promise<Client> {
    try {
      const rows = await this.db.insert(clients).values(input).returning();
      const row = rows[0];

      if (!row) {
        throw new Error('Insert into clients returned no rows');
      }

      return row;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateClientError();
      }
      throw error;
    }
  }

  async findById(id: string): Promise<Client | null> {
    const rows = await this.db.select().from(clients).where(eq(clients.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async findByIds(ids: string[]): Promise<Client[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.db.select().from(clients).where(inArray(clients.id, ids));
  }

  async findByEmailNormalized(emailNormalized: string): Promise<Client | null> {
    const rows = await this.db
      .select()
      .from(clients)
      .where(eq(clients.emailNormalized, emailNormalized))
      .limit(1);

    return rows[0] ?? null;
  }

  async list(): Promise<Client[]> {
    return this.db.select().from(clients).orderBy(clients.createdAt);
  }

  async updateProfile(id: string, input: UpdateClientProfileRecord): Promise<Client | null> {
    const rows = await this.db
      .update(clients)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(clients.id, id))
      .returning();

    return rows[0] ?? null;
  }
}
