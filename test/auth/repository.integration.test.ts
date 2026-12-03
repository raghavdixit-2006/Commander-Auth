import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateApiKey, hashSecret } from '../../src/modules/auth/internal/keys.js';
import {
  type CreateApiKeyRecord,
  DrizzleApiKeysRepository,
} from '../../src/modules/auth/internal/repository.js';

const PEPPER = 'integration-pepper-at-least-32-characters';

describe('DrizzleApiKeysRepository (integration)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let repository: DrizzleApiKeysRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    pool = new Pool({ connectionString: container.getConnectionUri() });

    const migrationsDir = join(process.cwd(), 'drizzle');
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

    for (const file of files) {
      await pool.query(await readFile(join(migrationsDir, file), 'utf8'));
    }

    repository = new DrizzleApiKeysRepository(drizzle({ client: pool }));
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  beforeEach(async () => {
    await pool.query('truncate table app_auth.api_keys');
  });

  function newKey(overrides: Partial<CreateApiKeyRecord> = {}): CreateApiKeyRecord {
    const generated = generateApiKey('live');

    return {
      clientId: '00000000-0000-4000-8000-000000000001',
      publicIdentifier: generated.publicIdentifier,
      keyHash: hashSecret(PEPPER, generated.secret),
      pepperVersion: 1,
      environment: 'live',
      label: 'integration',
      scopes: ['otp:write', 'client:read'],
      expiresAt: null,
      ...overrides,
    };
  }

  it('creates a key and reads it back by public identifier', async () => {
    const input = newKey();

    const created = await repository.create(input);

    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.scopes).toEqual(['otp:write', 'client:read']);

    const found = await repository.findByPublicIdentifier(input.publicIdentifier);

    expect(found?.id).toBe(created.id);
    expect(found?.keyHash).toBe(input.keyHash);
  });

  it('returns null for an unknown public identifier', async () => {
    expect(await repository.findByPublicIdentifier('0000000000000000')).toBeNull();
  });

  it('enforces the unique public identifier constraint', async () => {
    const input = newKey();
    await repository.create(input);

    await expect(
      repository.create(newKey({ publicIdentifier: input.publicIdentifier })),
    ).rejects.toThrow();
  });

  it('rejects an unknown environment at the database level', async () => {
    await expect(repository.create(newKey({ environment: 'staging' as 'live' }))).rejects.toThrow();
  });

  it('writes last_used_at only when the stored value is stale', async () => {
    const created = await repository.create(newKey());

    await repository.touchLastUsedAt(created.id, new Date(Date.now() + 60_000));
    const touched = await repository.findByPublicIdentifier(created.publicIdentifier);

    expect(touched?.lastUsedAt).toBeInstanceOf(Date);

    const firstValue = touched?.lastUsedAt?.getTime() ?? 0;
    await repository.touchLastUsedAt(created.id, new Date(Date.now() - 60_000));
    const unchanged = await repository.findByPublicIdentifier(created.publicIdentifier);

    expect(unchanged?.lastUsedAt?.getTime()).toBe(firstValue);
  });

  it('revokes once and reports the second attempt as a no-op', async () => {
    const created = await repository.create(newKey());
    const revokedAt = new Date('2026-01-01T00:00:00.000Z');

    const revoked = await repository.revoke(created.id, created.clientId, revokedAt);

    expect(revoked?.revokedAt?.toISOString()).toBe(revokedAt.toISOString());
    expect(await repository.revoke(created.id, created.clientId, new Date())).toBeNull();
  });

  it('scopes revocation to the owning client', async () => {
    const created = await repository.create(newKey());

    expect(
      await repository.revoke(created.id, '00000000-0000-4000-8000-0000000000bb', new Date()),
    ).toBeNull();
    expect(
      (await repository.findByPublicIdentifier(created.publicIdentifier))?.revokedAt,
    ).toBeNull();
  });

  it('lists a client’s keys in creation order', async () => {
    const clientId = '00000000-0000-4000-8000-0000000000aa';
    await repository.create(newKey({ clientId, label: 'first' }));
    await repository.create(newKey({ clientId, label: 'second' }));

    const rows = await repository.listByClient(clientId);

    expect(rows.map((row) => row.label)).toEqual(['first', 'second']);
  });
});
