import type {
  ApiKeysRepository,
  CreateApiKeyRecord,
} from '../../src/modules/auth/internal/repository.js';
import type { ApiKeyRow } from '../../src/modules/auth/internal/schema.js';

const FIXED_NOW = new Date('2026-01-01T00:00:00.000Z');

let sequence = 0;

export class FakeApiKeysRepository implements ApiKeysRepository {
  readonly rows = new Map<string, ApiKeyRow>();
  touchCalls = 0;
  failTouch = false;

  async create(input: CreateApiKeyRecord): Promise<ApiKeyRow> {
    const row: ApiKeyRow = {
      ...input,
      projectId: input.projectId ?? null,
      id: `10000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: FIXED_NOW,
    };

    this.rows.set(row.id, row);
    return row;
  }

  async findByPublicIdentifier(publicIdentifier: string): Promise<ApiKeyRow | null> {
    for (const row of this.rows.values()) {
      if (row.publicIdentifier === publicIdentifier) {
        return row;
      }
    }

    return null;
  }

  async touchLastUsedAt(id: string, olderThan: Date): Promise<void> {
    this.touchCalls += 1;

    if (this.failTouch) {
      throw new Error('simulated write failure');
    }

    const row = this.rows.get(id);

    if (!row || (row.lastUsedAt !== null && row.lastUsedAt >= olderThan)) {
      return;
    }

    row.lastUsedAt = FIXED_NOW;
  }

  async revoke(id: string, clientId: string, revokedAt: Date): Promise<ApiKeyRow | null> {
    const row = this.rows.get(id);

    if (!row || row.clientId !== clientId || row.revokedAt !== null) {
      return null;
    }

    row.revokedAt = revokedAt;
    return row;
  }

  async listByClient(clientId: string): Promise<ApiKeyRow[]> {
    return [...this.rows.values()]
      .filter((row) => row.clientId === clientId)
      .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
  }
}
