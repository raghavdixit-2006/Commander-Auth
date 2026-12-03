import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DrizzleUsageRepository } from '../../src/modules/usage/internal/repository.js';

const CLIENT_A = '00000000-0000-4000-8000-000000000001';
const CLIENT_B = '00000000-0000-4000-8000-000000000002';

describe('DrizzleUsageRepository (integration)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let repository: DrizzleUsageRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    pool = new Pool({ connectionString: container.getConnectionUri() });

    const migrationsDir = join(process.cwd(), 'drizzle');
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

    for (const file of files) {
      await pool.query(await readFile(join(migrationsDir, file), 'utf8'));
    }

    repository = new DrizzleUsageRepository(drizzle({ client: pool }));
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  beforeEach(async () => {
    await pool.query('truncate table usage.events');
  });

  const from = new Date('2026-01-01T00:00:00.000Z');
  const to = new Date('2026-01-31T23:59:59.000Z');

  it('counts by type within the window and for one tenant only', async () => {
    await repository.insert([
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-05T00:00:00Z') },
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-06T00:00:00Z') },
      { clientId: CLIENT_A, type: 'otp.verified', occurredAt: new Date('2026-01-07T00:00:00Z') },
      { clientId: CLIENT_B, type: 'otp.generated', occurredAt: new Date('2026-01-05T00:00:00Z') },
      // Outside the window.
      { clientId: CLIENT_A, type: 'email.sent', occurredAt: new Date('2026-02-05T00:00:00Z') },
    ]);

    const counts = await repository.countByType(CLIENT_A, from, to);

    expect(counts.sort((left, right) => left.type.localeCompare(right.type))).toEqual([
      { type: 'otp.generated', count: 2 },
      { type: 'otp.verified', count: 1 },
    ]);
  });

  it('returns an empty list for a tenant with no events', async () => {
    await repository.insert([
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-05T00:00:00Z') },
    ]);

    expect(await repository.countByType(CLIENT_B, from, to)).toEqual([]);
  });

  it('groups hourly buckets in UTC for one tenant only', async () => {
    await repository.insert([
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-05T10:05:00Z') },
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-05T10:55:00Z') },
      { clientId: CLIENT_A, type: 'otp.verified', occurredAt: new Date('2026-01-05T11:05:00Z') },
      { clientId: CLIENT_B, type: 'otp.generated', occurredAt: new Date('2026-01-05T10:30:00Z') },
    ]);

    const rows = await repository.seriesByType(CLIENT_A, from, to, 'hour');

    expect(rows).toEqual([
      {
        bucket: new Date('2026-01-05T10:00:00.000Z'),
        type: 'otp.generated',
        count: 2,
      },
      {
        bucket: new Date('2026-01-05T11:00:00.000Z'),
        type: 'otp.verified',
        count: 1,
      },
    ]);
  });

  it('groups daily buckets without a bound interval parameter', async () => {
    await repository.insert([
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-05T00:01:00Z') },
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-05T23:59:00Z') },
      { clientId: CLIENT_A, type: 'otp.verified', occurredAt: new Date('2026-01-05T12:00:00Z') },
    ]);

    const rows = await repository.seriesByType(CLIENT_A, from, to, 'day');

    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.bucket.getTime() === Date.parse('2026-01-05T00:00:00Z'))).toBe(
      true,
    );
    expect(rows.map((row) => [row.type, row.count]).sort()).toEqual([
      ['otp.generated', 2],
      ['otp.verified', 1],
    ]);
  });

  it('treats an empty batch as a no-op', async () => {
    await expect(repository.insert([])).resolves.toBeUndefined();
  });

  it('purges only events older than the cutoff, in batches', async () => {
    await repository.insert([
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2025-12-01T00:00:00Z') },
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2025-12-02T00:00:00Z') },
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2025-12-03T00:00:00Z') },
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-05T00:00:00Z') },
      { clientId: CLIENT_A, type: 'otp.generated', occurredAt: new Date('2026-01-06T00:00:00Z') },
    ]);

    const cutoff = new Date('2026-01-01T00:00:00Z');

    expect(await repository.purgeBefore(cutoff, 2)).toBe(2);
    expect(await repository.purgeBefore(cutoff, 2)).toBe(1);
    expect(await repository.purgeBefore(cutoff, 2)).toBe(0);

    const remaining = await pool.query('select count(*)::int as count from usage.events');
    expect(remaining.rows[0].count).toBe(2);
  });
});
