import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DrizzleClientsRepository,
  DuplicateClientError,
} from '../../src/modules/clients/internal/repository.js';

describe('DrizzleClientsRepository (integration)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let repository: DrizzleClientsRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    pool = new Pool({ connectionString: container.getConnectionUri() });

    // Apply the real migration files so the test also validates the DDL.
    const migrationsDir = join(process.cwd(), 'drizzle');
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

    for (const file of files) {
      await pool.query(await readFile(join(migrationsDir, file), 'utf8'));
    }

    repository = new DrizzleClientsRepository(drizzle({ client: pool }));
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  beforeEach(async () => {
    await pool.query('truncate table clients.clients');
  });

  const newClient = (suffix: string) => ({
    companyName: `Company ${suffix}`,
    email: `admin@${suffix}.test`,
    emailNormalized: `admin@${suffix}.test`,
    brandColor: '#2563EB',
  });

  it('creates a client and reads it back', async () => {
    const created = await repository.create(newClient('readback'));

    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.status).toBe('ACTIVE');
    expect(created.createdAt).toBeInstanceOf(Date);

    const found = await repository.findById(created.id);
    expect(found?.email).toBe('admin@readback.test');
  });

  it('enforces the unique email constraint', async () => {
    await repository.create(newClient('duplicate'));

    await expect(repository.create(newClient('duplicate'))).rejects.toBeInstanceOf(
      DuplicateClientError,
    );
  });

  it('returns null for an unknown id', async () => {
    expect(await repository.findById('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('finds by normalized email', async () => {
    await repository.create(newClient('lookup'));

    const found = await repository.findByEmailNormalized('admin@lookup.test');

    expect(found?.companyName).toBe('Company lookup');
  });

  it('lists clients in creation order', async () => {
    await repository.create(newClient('list-a'));
    await repository.create(newClient('list-b'));

    const rows = await repository.list();

    expect(rows.map((row) => row.emailNormalized)).toEqual([
      'admin@list-a.test',
      'admin@list-b.test',
    ]);
  });

  it('rejects a non-HTTPS logo at the database level', async () => {
    await expect(
      repository.create({ ...newClient('logo'), logoUrl: 'http://insecure.test/logo.png' }),
    ).rejects.toThrow();
  });

  it('rejects an invalid brand color at the database level', async () => {
    await expect(
      repository.create({ ...newClient('color'), brandColor: 'blue' }),
    ).rejects.toThrow();
  });

  it('updates branding fields and clears them with null', async () => {
    const created = await repository.create(newClient('update'));

    const updated = await repository.updateProfile(created.id, {
      displayName: 'Acme Mail',
      logoUrl: 'https://cdn.example.test/logo.png',
      brandColor: '#135C42',
    });

    expect(updated).toMatchObject({
      displayName: 'Acme Mail',
      logoUrl: 'https://cdn.example.test/logo.png',
      brandColor: '#135C42',
    });

    const cleared = await repository.updateProfile(created.id, {
      displayName: null,
      logoUrl: null,
      brandColor: null,
    });

    expect(cleared).toMatchObject({ displayName: null, logoUrl: null, brandColor: null });
  });

  it('returns null when updating an unknown client', async () => {
    expect(
      await repository.updateProfile('00000000-0000-4000-8000-0000000000ff', {
        displayName: 'Nobody',
      }),
    ).toBeNull();
  });
});
