import { and, desc, eq, gt, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { OutboxBacklog } from '../../../platform/ops.js';
import type { PageCursor } from '../../../platform/pagination.js';
import {
  idempotencyKeys,
  type OutboxRow,
  otpOutbox,
  type VerificationRow,
  type VerificationStatus,
  verifications,
} from './schema.js';

export interface CreateVerificationRecord {
  id: string;
  clientId: string;
  email: string;
  emailNormalized: string;
  maxAttempts: number;
  hmacVersion: number;
  metadata: Record<string, string> | null;
  expiresAt: Date;
  outboxPayloadEncrypted: string;
}

export type ResendOutcome =
  | { kind: 'ok'; verification: VerificationRow }
  | { kind: 'not_found' }
  | { kind: 'expired' }
  | { kind: 'not_active'; status: VerificationStatus }
  | { kind: 'max_resends' };

export interface ClaimIdempotencyInput {
  clientId: string;
  key: string;
  requestHash: string;
  now: Date;
  expiresAt: Date;
}

export type IdempotencyClaim =
  | { kind: 'acquired' }
  | { kind: 'replay'; response: Record<string, unknown> }
  | { kind: 'reused' }
  | { kind: 'in_progress' };

export interface RotateForResendRecord {
  id: string;
  clientId: string;
  now: Date;
  expiresAt: Date;
  maxResends: number;
  outboxPayloadEncrypted: string;
}

export interface VerificationListQuery {
  /** Fetch one more than the page size to learn whether a next page exists. */
  limit: number;
  before?: PageCursor;
  status?: VerificationStatus;
}

export interface OtpRepository {
  /** Verification and outbox row commit together or not at all. */
  createWithOutbox(input: CreateVerificationRecord): Promise<VerificationRow>;
  findById(id: string, clientId: string): Promise<VerificationRow | null>;
  /** Newest first, tenant-scoped, keyset paginated on `(created_at, id)`. */
  listByClient(clientId: string, query: VerificationListQuery): Promise<VerificationRow[]>;
  recordAttempt(id: string, clientId: string, attempts: number, now: Date): Promise<void>;
  markVerified(
    id: string,
    clientId: string,
    attempts: number,
    now: Date,
  ): Promise<VerificationRow | null>;
  setStatus(
    id: string,
    clientId: string,
    status: Extract<VerificationStatus, 'EXPIRED' | 'INVALIDATED'>,
    now: Date,
    attempts?: number,
  ): Promise<void>;
  /**
   * Atomically enforces "pending, not expired, resends remaining" and swaps
   * the pending outbox row for a new one. The row update serializes concurrent
   * resends, so only the last committed challenge has a live outbox row.
   */
  rotateForResend(input: RotateForResendRecord): Promise<ResendOutcome>;
  listPendingOutbox(limit: number): Promise<OutboxRow[]>;
  /**
   * Claims available rows for the notification handoff. `SKIP LOCKED` lets
   * several worker processes run without stepping on each other; the lease
   * timestamp lets a crashed worker's rows be reclaimed.
   */
  claimOutbox(
    workerId: string,
    limit: number,
    now: Date,
    leaseSeconds: number,
  ): Promise<OutboxRow[]>;
  /** Returns false when the row was superseded before it could be completed. */
  markOutboxSent(id: string, now: Date): Promise<boolean>;
  /**
   * Returns a claimed row to the queue, or marks it `DEAD` once it has been
   * claimed `maxAttempts` times.
   */
  releaseOutbox(
    id: string,
    error: string,
    availableAt: Date,
    now: Date,
    maxAttempts: number,
  ): Promise<void>;
  markOutboxDead(id: string, error: string, now: Date): Promise<void>;
  /**
   * Claims an idempotency key or reports what happened to an earlier claim.
   * Expired rows are reclaimed in place; a concurrent first request yields
   * `in_progress` instead of running the operation twice.
   */
  claimIdempotency(input: ClaimIdempotencyInput): Promise<IdempotencyClaim>;
  /** Stores the serialized response for later replays. */
  completeIdempotency(
    clientId: string,
    key: string,
    requestHash: string,
    response: Record<string, unknown>,
  ): Promise<void>;
  /** Drops an incomplete claim so a failed request can be retried. */
  releaseIdempotency(clientId: string, key: string, requestHash: string): Promise<void>;
  /** Deletes at most `limit` expired idempotency rows. */
  purgeExpiredIdempotency(cutoff: Date, limit: number): Promise<number>;
  /** Counts by status for the ops check; no payload is read. */
  backlog(): Promise<OutboxBacklog>;
  /**
   * Deletes at most `limit` terminal verifications older than `cutoff`, plus
   * their outbox rows. Pending challenges are always retained.
   */
  purgeBefore(cutoff: Date, limit: number): Promise<number>;
}

/** Raw SQL (`FOR UPDATE`) returns snake_case columns; normalise them once. */
function mapOutboxRow(row: Record<string, unknown>): OutboxRow {
  return {
    id: row.id as string,
    verificationId: row.verification_id as string,
    eventType: row.event_type as string,
    payloadEncrypted: row.payload_encrypted as string,
    status: row.status as OutboxRow['status'],
    attempts: Number(row.attempts),
    availableAt: new Date(row.available_at as string | Date),
    claimedAt: row.claimed_at ? new Date(row.claimed_at as string | Date) : null,
    claimedBy: (row.claimed_by as string | null) ?? null,
    sentAt: row.sent_at ? new Date(row.sent_at as string | Date) : null,
    lastError: (row.last_error as string | null) ?? null,
    createdAt: new Date(row.created_at as string | Date),
    updatedAt: new Date(row.updated_at as string | Date),
  };
}

export class DrizzleOtpRepository implements OtpRepository {
  constructor(private readonly db: NodePgDatabase) {}

  async createWithOutbox(input: CreateVerificationRecord): Promise<VerificationRow> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .insert(verifications)
        .values({
          id: input.id,
          clientId: input.clientId,
          email: input.email,
          emailNormalized: input.emailNormalized,
          status: 'PENDING',
          attempts: 0,
          maxAttempts: input.maxAttempts,
          resendCount: 0,
          hmacVersion: input.hmacVersion,
          metadata: input.metadata,
          expiresAt: input.expiresAt,
        })
        .returning();

      const row = rows[0];

      if (!row) {
        throw new Error('Insert into verifications returned no rows');
      }

      await tx.insert(otpOutbox).values({
        verificationId: input.id,
        payloadEncrypted: input.outboxPayloadEncrypted,
      });

      return row;
    });
  }

  async findById(id: string, clientId: string): Promise<VerificationRow | null> {
    const rows = await this.db
      .select()
      .from(verifications)
      .where(and(eq(verifications.id, id), eq(verifications.clientId, clientId)))
      .limit(1);

    return rows[0] ?? null;
  }

  async listByClient(clientId: string, query: VerificationListQuery): Promise<VerificationRow[]> {
    const filters = [eq(verifications.clientId, clientId)];

    if (query.status !== undefined) {
      filters.push(eq(verifications.status, query.status));
    }

    if (query.before !== undefined) {
      const before = query.before;
      filters.push(
        or(
          lt(verifications.createdAt, before.createdAt),
          and(eq(verifications.createdAt, before.createdAt), lt(verifications.id, before.id)),
        ) ?? sql`false`,
      );
    }

    return this.db
      .select()
      .from(verifications)
      .where(and(...filters))
      .orderBy(desc(verifications.createdAt), desc(verifications.id))
      .limit(query.limit);
  }

  async recordAttempt(id: string, clientId: string, attempts: number, now: Date): Promise<void> {
    await this.db
      .update(verifications)
      .set({ attempts, updatedAt: now })
      .where(
        and(
          eq(verifications.id, id),
          eq(verifications.clientId, clientId),
          eq(verifications.status, 'PENDING'),
        ),
      );
  }

  async markVerified(
    id: string,
    clientId: string,
    attempts: number,
    now: Date,
  ): Promise<VerificationRow | null> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(verifications)
        .set({ status: 'VERIFIED', attempts, verifiedAt: now, updatedAt: now })
        .where(
          and(
            eq(verifications.id, id),
            eq(verifications.clientId, clientId),
            eq(verifications.status, 'PENDING'),
          ),
        )
        .returning();

      const row = rows[0];

      if (!row) {
        return null;
      }

      // The code has been used; any delivery still queued for it must not go
      // out, or the recipient would receive a dead code after verification.
      await tx
        .update(otpOutbox)
        .set({ status: 'SUPERSEDED', updatedAt: now })
        .where(
          and(eq(otpOutbox.verificationId, id), inArray(otpOutbox.status, ['PENDING', 'CLAIMED'])),
        );

      return row;
    });
  }

  async setStatus(
    id: string,
    clientId: string,
    status: Extract<VerificationStatus, 'EXPIRED' | 'INVALIDATED'>,
    now: Date,
    attempts?: number,
  ): Promise<void> {
    await this.db
      .update(verifications)
      .set({
        status,
        updatedAt: now,
        ...(attempts !== undefined ? { attempts } : {}),
      })
      .where(
        and(
          eq(verifications.id, id),
          eq(verifications.clientId, clientId),
          eq(verifications.status, 'PENDING'),
        ),
      );
  }

  async rotateForResend(input: RotateForResendRecord): Promise<ResendOutcome> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(verifications)
        .set({
          resendCount: sql`${verifications.resendCount} + 1`,
          attempts: 0,
          expiresAt: input.expiresAt,
          updatedAt: input.now,
        })
        .where(
          and(
            eq(verifications.id, input.id),
            eq(verifications.clientId, input.clientId),
            eq(verifications.status, 'PENDING'),
            gt(verifications.expiresAt, input.now),
            lt(verifications.resendCount, input.maxResends),
          ),
        )
        .returning();

      const row = rows[0];

      if (!row) {
        const existing = (
          await tx
            .select()
            .from(verifications)
            .where(and(eq(verifications.id, input.id), eq(verifications.clientId, input.clientId)))
            .limit(1)
        )[0];

        if (!existing) {
          return { kind: 'not_found' };
        }

        if (existing.status !== 'PENDING') {
          return { kind: 'not_active', status: existing.status };
        }

        if (existing.expiresAt.getTime() <= input.now.getTime()) {
          return { kind: 'expired' };
        }

        return { kind: 'max_resends' };
      }

      await tx
        .update(otpOutbox)
        .set({ status: 'SUPERSEDED', updatedAt: input.now })
        .where(
          and(
            eq(otpOutbox.verificationId, input.id),
            inArray(otpOutbox.status, ['PENDING', 'CLAIMED']),
          ),
        );

      await tx.insert(otpOutbox).values({
        verificationId: input.id,
        payloadEncrypted: input.outboxPayloadEncrypted,
      });

      return { kind: 'ok', verification: row };
    });
  }

  async listPendingOutbox(limit: number): Promise<OutboxRow[]> {
    return this.db
      .select()
      .from(otpOutbox)
      .where(eq(otpOutbox.status, 'PENDING'))
      .orderBy(otpOutbox.createdAt)
      .limit(limit);
  }

  async claimOutbox(
    workerId: string,
    limit: number,
    now: Date,
    leaseSeconds: number,
  ): Promise<OutboxRow[]> {
    const leaseCutoff = new Date(now.getTime() - leaseSeconds * 1000);

    // Raw SQL because the row selection needs FOR UPDATE SKIP LOCKED, which
    // Drizzle's query builder does not express.
    const result = await this.db.execute(sql`
      with claimed as (
        select id
        from otp.otp_outbox
        where (status = 'PENDING' and available_at <= ${now})
           or (status = 'CLAIMED' and claimed_at < ${leaseCutoff})
        order by available_at
        limit ${limit}
        for update skip locked
      )
      update otp.otp_outbox as o
      set status = 'CLAIMED',
          claimed_at = ${now},
          claimed_by = ${workerId},
          attempts = o.attempts + 1,
          updated_at = ${now}
      from claimed
      where o.id = claimed.id
      returning o.*
    `);

    return result.rows.map(mapOutboxRow);
  }

  async markOutboxSent(id: string, now: Date): Promise<boolean> {
    const rows = await this.db
      .update(otpOutbox)
      .set({ status: 'SENT', sentAt: now, updatedAt: now })
      .where(and(eq(otpOutbox.id, id), eq(otpOutbox.status, 'CLAIMED')))
      .returning({ id: otpOutbox.id });

    return rows.length > 0;
  }

  async releaseOutbox(
    id: string,
    error: string,
    availableAt: Date,
    now: Date,
    maxAttempts: number,
  ): Promise<void> {
    await this.db
      .update(otpOutbox)
      .set({
        status: sql`case when ${otpOutbox.attempts} >= ${maxAttempts} then 'DEAD' else 'PENDING' end`,
        lastError: error,
        availableAt,
        claimedAt: null,
        claimedBy: null,
        updatedAt: now,
      })
      .where(and(eq(otpOutbox.id, id), eq(otpOutbox.status, 'CLAIMED')));
  }

  async markOutboxDead(id: string, error: string, now: Date): Promise<void> {
    await this.db
      .update(otpOutbox)
      .set({ status: 'DEAD', lastError: error, updatedAt: now })
      .where(and(eq(otpOutbox.id, id), inArray(otpOutbox.status, ['PENDING', 'CLAIMED'])));
  }

  async claimIdempotency(input: ClaimIdempotencyInput): Promise<IdempotencyClaim> {
    // An expired row is reusable: reset it in place instead of deleting, which
    // keeps the unique (client, key) constraint authoritative under races.
    const reclaimed = await this.db
      .update(idempotencyKeys)
      .set({
        requestHash: input.requestHash,
        response: null,
        createdAt: input.now,
        expiresAt: input.expiresAt,
      })
      .where(
        and(
          eq(idempotencyKeys.clientId, input.clientId),
          eq(idempotencyKeys.key, input.key),
          lte(idempotencyKeys.expiresAt, input.now),
        ),
      )
      .returning({ id: idempotencyKeys.id });

    if (reclaimed.length > 0) {
      return { kind: 'acquired' };
    }

    const inserted = await this.db
      .insert(idempotencyKeys)
      .values({
        clientId: input.clientId,
        key: input.key,
        requestHash: input.requestHash,
        expiresAt: input.expiresAt,
      })
      .onConflictDoNothing({ target: [idempotencyKeys.clientId, idempotencyKeys.key] })
      .returning({ id: idempotencyKeys.id });

    if (inserted.length > 0) {
      return { kind: 'acquired' };
    }

    const rows = await this.db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.clientId, input.clientId), eq(idempotencyKeys.key, input.key)))
      .limit(1);
    const row = rows[0];

    if (!row) {
      throw new Error('Idempotency row disappeared after a unique conflict');
    }

    if (row.requestHash !== input.requestHash) {
      return { kind: 'reused' };
    }

    return row.response === null
      ? { kind: 'in_progress' }
      : { kind: 'replay', response: row.response };
  }

  async completeIdempotency(
    clientId: string,
    key: string,
    requestHash: string,
    response: Record<string, unknown>,
  ): Promise<void> {
    await this.db
      .update(idempotencyKeys)
      .set({ response })
      .where(
        and(
          eq(idempotencyKeys.clientId, clientId),
          eq(idempotencyKeys.key, key),
          eq(idempotencyKeys.requestHash, requestHash),
          isNull(idempotencyKeys.response),
        ),
      );
  }

  async releaseIdempotency(clientId: string, key: string, requestHash: string): Promise<void> {
    await this.db
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.clientId, clientId),
          eq(idempotencyKeys.key, key),
          eq(idempotencyKeys.requestHash, requestHash),
          isNull(idempotencyKeys.response),
        ),
      );
  }

  async purgeExpiredIdempotency(cutoff: Date, limit: number): Promise<number> {
    const rows = await this.db
      .delete(idempotencyKeys)
      .where(
        inArray(
          idempotencyKeys.id,
          this.db
            .select({ id: idempotencyKeys.id })
            .from(idempotencyKeys)
            .where(lt(idempotencyKeys.expiresAt, cutoff))
            .limit(limit),
        ),
      )
      .returning({ id: idempotencyKeys.id });

    return rows.length;
  }

  async backlog(): Promise<OutboxBacklog> {
    const result = await this.db.execute(sql`
      select
        count(*) filter (where status = 'PENDING')::int as pending,
        count(*) filter (where status = 'CLAIMED')::int as claimed,
        count(*) filter (where status = 'DEAD')::int as dead,
        min(available_at) filter (where status = 'PENDING') as oldest_pending
      from otp.otp_outbox
    `);
    const row = result.rows[0] as
      | { pending: number; claimed: number; dead: number; oldest_pending: string | null }
      | undefined;

    return {
      pending: Number(row?.pending ?? 0),
      claimed: Number(row?.claimed ?? 0),
      dead: Number(row?.dead ?? 0),
      oldestPendingAt: row?.oldest_pending ? new Date(row.oldest_pending) : null,
    };
  }

  async purgeBefore(cutoff: Date, limit: number): Promise<number> {
    // One statement: select terminal verifications, delete their outbox rows,
    // then delete the verifications. A data-modifying CTE runs exactly once
    // even though `deleted_outbox` is not referenced by the final delete.
    const result = await this.db.execute(sql`
      with expired as (
        select id
        from otp.verifications
        where created_at < ${cutoff}
          and status in ('VERIFIED', 'EXPIRED', 'INVALIDATED')
        order by created_at
        limit ${limit}
        for update skip locked
      ), deleted_outbox as (
        delete from otp.otp_outbox as o
        using expired as e
        where o.verification_id = e.id
        returning o.id
      )
      delete from otp.verifications as v
      using expired as e
      where v.id = e.id
      returning v.id
    `);

    return result.rows.length;
  }
}
