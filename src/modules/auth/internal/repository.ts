import { and, eq, isNull, lt, or } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ApiKeyEnvironment } from './keys.js';
import { type ApiKeyRow, apiKeys } from './schema.js';

export interface CreateApiKeyRecord {
  clientId: string;
  projectId?: string | null;
  publicIdentifier: string;
  keyHash: string;
  pepperVersion: number;
  environment: ApiKeyEnvironment;
  label: string | null;
  scopes: string[];
  expiresAt: Date | null;
}

export interface ApiKeysRepository {
  create(input: CreateApiKeyRecord): Promise<ApiKeyRow>;
  findByPublicIdentifier(publicIdentifier: string): Promise<ApiKeyRow | null>;
  touchLastUsedAt(id: string, olderThan: Date): Promise<void>;
  revoke(id: string, clientId: string, revokedAt: Date): Promise<ApiKeyRow | null>;
  listByClient(clientId: string): Promise<ApiKeyRow[]>;
}

export class DrizzleApiKeysRepository implements ApiKeysRepository {
  constructor(private readonly db: NodePgDatabase) {}

  async create(input: CreateApiKeyRecord): Promise<ApiKeyRow> {
    const rows = await this.db.insert(apiKeys).values(input).returning();
    const row = rows[0];

    if (!row) {
      throw new Error('Insert into api_keys returned no rows');
    }

    return row;
  }

  async findByPublicIdentifier(publicIdentifier: string): Promise<ApiKeyRow | null> {
    const rows = await this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.publicIdentifier, publicIdentifier))
      .limit(1);

    return rows[0] ?? null;
  }

  /**
   * Only writes when the stored timestamp is stale. Calling this on every
   * request keeps a hot key from generating a write per call.
   */
  async touchLastUsedAt(id: string, olderThan: Date): Promise<void> {
    await this.db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(
        and(eq(apiKeys.id, id), or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, olderThan))),
      );
  }

  async revoke(id: string, clientId: string, revokedAt: Date): Promise<ApiKeyRow | null> {
    const rows = await this.db
      .update(apiKeys)
      .set({ revokedAt })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.clientId, clientId), isNull(apiKeys.revokedAt)))
      .returning();

    return rows[0] ?? null;
  }

  async listByClient(clientId: string): Promise<ApiKeyRow[]> {
    return this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.clientId, clientId))
      .orderBy(apiKeys.createdAt);
  }
}
