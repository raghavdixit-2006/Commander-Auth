import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type CreateVerificationRecord,
  DrizzleOtpRepository,
} from '../../src/modules/otp/internal/repository.js';

const CLIENT_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_CLIENT_ID = '00000000-0000-4000-8000-000000000002';

describe('DrizzleOtpRepository (integration)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let repository: DrizzleOtpRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    pool = new Pool({ connectionString: container.getConnectionUri() });

    const migrationsDir = join(process.cwd(), 'drizzle');
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

    for (const file of files) {
      await pool.query(await readFile(join(migrationsDir, file), 'utf8'));
    }

    repository = new DrizzleOtpRepository(drizzle({ client: pool }));
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  beforeEach(async () => {
    await pool.query('truncate table otp.otp_outbox, otp.verifications');
  });

  let sequence = 0;

  function newVerification(
    overrides: Partial<CreateVerificationRecord> = {},
  ): CreateVerificationRecord {
    sequence += 1;

    return {
      id: randomUUID(),
      clientId: CLIENT_ID,
      email: 'user@example.test',
      emailNormalized: 'user@example.test',
      maxAttempts: 5,
      hmacVersion: 1,
      metadata: { orderId: String(sequence) },
      expiresAt: new Date(Date.now() + 300_000),
      outboxPayloadEncrypted: `v1.payload.${sequence}`,
      ...overrides,
    };
  }

  async function outboxCount(verificationId: string): Promise<number> {
    const result = await pool.query(
      'select count(*)::int as count from otp.otp_outbox where verification_id = $1',
      [verificationId],
    );

    return (result.rows[0] as { count: number }).count;
  }

  async function outboxStatuses(verificationId: string): Promise<string[]> {
    const result = await pool.query(
      'select status from otp.otp_outbox where verification_id = $1 order by created_at',
      [verificationId],
    );

    return (result.rows as Array<{ status: string }>).map((row) => row.status);
  }

  it('creates the verification and its outbox row together', async () => {
    const input = newVerification();

    const created = await repository.createWithOutbox(input);

    expect(created.status).toBe('PENDING');
    expect(created.attempts).toBe(0);
    expect(created.clientId).toBe(CLIENT_ID);
    expect(await outboxCount(input.id)).toBe(1);
    expect(await outboxStatuses(input.id)).toEqual(['PENDING']);
  });

  it('scopes lookups by client', async () => {
    const created = await repository.createWithOutbox(newVerification());

    expect((await repository.findById(created.id, CLIENT_ID))?.id).toBe(created.id);
    expect(await repository.findById(created.id, OTHER_CLIENT_ID)).toBeNull();
    expect(await repository.findById('00000000-0000-4000-8000-0000000000ff', CLIENT_ID)).toBeNull();
  });

  it('records attempts on a pending verification', async () => {
    const created = await repository.createWithOutbox(newVerification());

    await repository.recordAttempt(created.id, CLIENT_ID, 2, new Date());

    expect((await repository.findById(created.id, CLIENT_ID))?.attempts).toBe(2);
  });

  it('marks verified and supersedes the pending delivery', async () => {
    const created = await repository.createWithOutbox(newVerification());
    const now = new Date();

    const verified = await repository.markVerified(created.id, CLIENT_ID, 1, now);

    expect(verified?.status).toBe('VERIFIED');
    expect(verified?.verifiedAt?.getTime()).toBe(now.getTime());
    expect(await outboxStatuses(created.id)).toEqual(['SUPERSEDED']);
    // A second transition is a no-op.
    expect(await repository.markVerified(created.id, CLIENT_ID, 1, now)).toBeNull();
  });

  it('only moves pending rows to a terminal state', async () => {
    const created = await repository.createWithOutbox(newVerification());
    const now = new Date();

    await repository.setStatus(created.id, CLIENT_ID, 'INVALIDATED', now, 5);

    expect(await repository.setStatus(created.id, CLIENT_ID, 'EXPIRED', now)).toBeUndefined();
    expect((await repository.findById(created.id, CLIENT_ID))?.status).toBe('INVALIDATED');
  });

  it('rotates the challenge on resend and supersedes the old delivery', async () => {
    const created = await repository.createWithOutbox(newVerification());
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 300_000);

    const outcome = await repository.rotateForResend({
      id: created.id,
      clientId: CLIENT_ID,
      now,
      expiresAt,
      maxResends: 3,
      outboxPayloadEncrypted: 'v1.payload.rotated',
    });

    expect(outcome.kind).toBe('ok');

    const row = await repository.findById(created.id, CLIENT_ID);
    expect(row?.resendCount).toBe(1);
    expect(row?.attempts).toBe(0);
    expect(row?.expiresAt.getTime()).toBe(expiresAt.getTime());
    expect(await outboxStatuses(created.id)).toEqual(['SUPERSEDED', 'PENDING']);
  });

  it('refuses to resend a non-pending, expired, or over-limit verification', async () => {
    const active = await repository.createWithOutbox(newVerification());
    const now = new Date();

    const verified = await repository.createWithOutbox(newVerification());
    await repository.markVerified(verified.id, CLIENT_ID, 1, now);

    expect(
      (
        await repository.rotateForResend({
          id: verified.id,
          clientId: CLIENT_ID,
          now,
          expiresAt: new Date(now.getTime() + 300_000),
          maxResends: 3,
          outboxPayloadEncrypted: 'v1.payload',
        })
      ).kind,
    ).toBe('not_active');

    const expired = await repository.createWithOutbox(
      newVerification({ expiresAt: new Date(now.getTime() - 1000) }),
    );

    expect(
      (
        await repository.rotateForResend({
          id: expired.id,
          clientId: CLIENT_ID,
          now,
          expiresAt: new Date(now.getTime() + 300_000),
          maxResends: 3,
          outboxPayloadEncrypted: 'v1.payload',
        })
      ).kind,
    ).toBe('expired');

    expect(
      (
        await repository.rotateForResend({
          id: active.id,
          clientId: CLIENT_ID,
          now,
          expiresAt: new Date(now.getTime() + 300_000),
          maxResends: 0,
          outboxPayloadEncrypted: 'v1.payload',
        })
      ).kind,
    ).toBe('max_resends');

    expect(
      (
        await repository.rotateForResend({
          id: '00000000-0000-4000-8000-0000000000ff',
          clientId: CLIENT_ID,
          now,
          expiresAt: new Date(now.getTime() + 300_000),
          maxResends: 3,
          outboxPayloadEncrypted: 'v1.payload',
        })
      ).kind,
    ).toBe('not_found');
  });

  it('lists pending outbox rows only', async () => {
    const first = await repository.createWithOutbox(newVerification());
    const second = await repository.createWithOutbox(newVerification());
    await repository.markVerified(second.id, CLIENT_ID, 1, new Date());

    const pending = await repository.listPendingOutbox(10);

    expect(pending.map((row) => row.verificationId)).toEqual([first.id]);
  });
});
