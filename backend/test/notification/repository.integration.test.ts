import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type CreateDeliveryRecord,
  DrizzleNotificationRepository,
} from '../../src/modules/notification/internal/repository.js';

const CLIENT_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_CLIENT_ID = '00000000-0000-4000-8000-000000000002';
const VERIFICATION_ID = '00000000-0000-4000-8000-0000000000aa';

describe('DrizzleNotificationRepository (integration)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let repository: DrizzleNotificationRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    pool = new Pool({ connectionString: container.getConnectionUri() });

    const migrationsDir = join(process.cwd(), 'drizzle');
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

    for (const file of files) {
      await pool.query(await readFile(join(migrationsDir, file), 'utf8'));
    }

    repository = new DrizzleNotificationRepository(drizzle({ client: pool }));
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  beforeEach(async () => {
    await pool.query('truncate table notification.email_deliveries');
  });

  function record(overrides: Partial<CreateDeliveryRecord> = {}): CreateDeliveryRecord {
    return {
      outboxId: randomUUID(),
      verificationId: VERIFICATION_ID,
      clientId: CLIENT_ID,
      provider: 'mailpit',
      payloadEncrypted: 'v1.payload',
      maxAttempts: 3,
      ...overrides,
    };
  }

  it('is idempotent on the outbox id', async () => {
    const input = record();
    const now = new Date();

    const first = await repository.upsertFromOutbox(input, now);
    const second = await repository.upsertFromOutbox(input, now);

    expect(second.id).toBe(first.id);
    expect(second.status).toBe('PENDING');

    const count = await pool.query(
      'select count(*)::int as count from notification.email_deliveries',
    );
    expect(count.rows[0].count).toBe(1);
  });

  it('claims due rows once and hides them behind the lease', async () => {
    const now = new Date();
    const created = await repository.upsertFromOutbox(record(), now);

    const claimed = await repository.claimDue('worker-1', 10, now, 60);

    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.id).toBe(created.id);
    expect(claimed[0]?.status).toBe('SENDING');
    expect(claimed[0]?.attempts).toBe(1);

    expect(await repository.claimDue('worker-2', 10, now, 60)).toHaveLength(0);

    const later = new Date(now.getTime() + 61_000);
    const reclaimed = await repository.claimDue('worker-2', 10, later, 60);

    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]?.attempts).toBe(2);
  });

  it('never hands the same delivery to two workers under contention', async () => {
    const total = 4;
    const now = new Date();

    for (let i = 0; i < total; i += 1) {
      await repository.upsertFromOutbox(record(), now);
    }

    const [first, second] = await Promise.all([
      repository.claimDue('worker-1', 10, now, 60),
      repository.claimDue('worker-2', 10, now, 60),
    ]);

    const ids = [...first, ...second].map((row) => row.id);

    expect(ids).toHaveLength(total);
    expect(new Set(ids).size).toBe(total);
  });

  it('does not claim rows scheduled in the future', async () => {
    const now = new Date();
    await repository.upsertFromOutbox(record(), now);
    const [claimed] = await repository.claimDue('worker-1', 10, now, 60);

    await repository.markAttemptFailed(
      claimed?.id ?? '',
      'temporary',
      false,
      new Date(now.getTime() + 30_000),
      now,
    );

    expect(await repository.claimDue('worker-1', 10, now, 60)).toHaveLength(0);
    expect(
      await repository.claimDue('worker-1', 10, new Date(now.getTime() + 31_000), 60),
    ).toHaveLength(1);
  });

  it('marks a claim sent', async () => {
    const now = new Date();
    await repository.upsertFromOutbox(record(), now);
    const [claimed] = await repository.claimDue('worker-1', 10, now, 60);

    await repository.markSent(claimed?.id ?? '', 'provider-message-1', now);

    const row = await repository.findById(claimed?.id ?? '');
    expect(row?.status).toBe('SENT');
    expect(row?.providerMessageId).toBe('provider-message-1');
    expect(row?.sentAt?.getTime()).toBe(now.getTime());
  });

  it('moves an exhausted delivery to DEAD', async () => {
    const now = new Date();
    await repository.upsertFromOutbox(record({ maxAttempts: 1 }), now);
    const [claimed] = await repository.claimDue('worker-1', 10, now, 60);

    await repository.markAttemptFailed(claimed?.id ?? '', 'provider down', true, now, now);

    const row = await repository.findById(claimed?.id ?? '');
    expect(row?.status).toBe('DEAD');
    expect(row?.lastError).toBe('provider down');
  });

  it('supersedes a queued or in-flight delivery', async () => {
    const now = new Date();
    await repository.upsertFromOutbox(record(), now);
    const [claimed] = await repository.claimDue('worker-1', 10, now, 60);

    await repository.markSuperseded(claimed?.id ?? '', now);

    expect((await repository.findById(claimed?.id ?? ''))?.status).toBe('SUPERSEDED');
  });

  it('reports backlog counts without reading payloads', async () => {
    const now = new Date();
    const dead = await repository.upsertFromOutbox(record(), now);
    await repository.upsertFromOutbox(record(), now);
    await repository.upsertFromOutbox(record(), now);
    const waiting = await repository.upsertFromOutbox(record(), now);

    // Claim three of four rows; the fourth stays PENDING.
    await repository.claimDue('worker-1', 3, now, 60);
    await pool.query("update notification.email_deliveries set status = 'DEAD' where id = $1", [
      dead.id,
    ]);

    const backlog = await repository.backlog();

    expect(backlog.pending).toBe(1);
    expect(backlog.sending).toBe(2);
    expect(backlog.dead).toBe(1);
    expect(backlog.oldestPendingAt).not.toBeNull();
    expect(waiting.id).toBeDefined();
  });

  it('lists a tenant’s deliveries newest first with keyset pagination', async () => {
    const now = new Date();
    const oldest = await repository.upsertFromOutbox(record(), now);
    const middle = await repository.upsertFromOutbox(record(), now);
    const newest = await repository.upsertFromOutbox(record(), now);
    const other = await repository.upsertFromOutbox(record({ clientId: OTHER_CLIENT_ID }), now);

    await pool.query(
      `update notification.email_deliveries
         set created_at = case id
           when $1 then '2026-01-01T00:00:00Z'::timestamptz
           when $2 then '2026-01-02T00:00:00Z'::timestamptz
           when $3 then '2026-01-03T00:00:00Z'::timestamptz
           else '2026-01-04T00:00:00Z'::timestamptz
         end
       where id = any($4)`,
      [oldest.id, middle.id, newest.id, [oldest.id, middle.id, newest.id, other.id]],
    );

    const firstPage = await repository.listByClient(CLIENT_ID, { limit: 2 });

    expect(firstPage.map((row) => row.id)).toEqual([newest.id, middle.id]);

    const secondPage = await repository.listByClient(CLIENT_ID, {
      limit: 2,
      before: { createdAt: new Date('2026-01-02T00:00:00.000Z'), id: middle.id },
    });

    expect(secondPage.map((row) => row.id)).toEqual([oldest.id]);
    expect(
      (await repository.listByClient(OTHER_CLIENT_ID, { limit: 10 })).map((row) => row.id),
    ).toEqual([other.id]);
  });

  it('purges terminal deliveries older than the cutoff but keeps pending ones', async () => {
    const now = new Date();
    const sent = await repository.upsertFromOutbox(record(), now);
    const dead = await repository.upsertFromOutbox(record({ maxAttempts: 1 }), now);
    const pending = await repository.upsertFromOutbox(record(), now);

    await pool.query("update notification.email_deliveries set status = 'SENT' where id = $1", [
      sent.id,
    ]);
    await pool.query("update notification.email_deliveries set status = 'DEAD' where id = $1", [
      dead.id,
    ]);

    // The fake clock cannot set created_at through the repository; age the rows
    // directly so the cutoff is deterministic.
    await pool.query(
      "update notification.email_deliveries set created_at = '2025-01-01T00:00:00Z'",
    );

    expect(await repository.purgeBefore(now, 10)).toBe(2);

    const remaining = await pool.query(
      'select id, status from notification.email_deliveries order by id',
    );
    expect(remaining.rows).toHaveLength(1);
    expect(remaining.rows[0]).toMatchObject({ id: pending.id, status: 'PENDING' });
  });
});
