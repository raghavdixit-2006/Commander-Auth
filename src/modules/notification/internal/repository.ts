import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { DeliveryBacklog } from '../../../platform/ops.js';
import type { PageCursor } from '../../../platform/pagination.js';
import { type DeliveryRow, emailDeliveries } from './schema.js';

const TERMINAL_STATUSES = ['SENT', 'DEAD', 'SUPERSEDED'] as const;

export interface CreateDeliveryRecord {
  outboxId: string;
  verificationId: string;
  clientId: string;
  provider: string;
  payloadEncrypted: string;
  maxAttempts: number;
}

export interface DeliveryListQuery {
  /** Fetch one more than the page size to learn whether a next page exists. */
  limit: number;
  before?: PageCursor;
}

export interface NotificationRepository {
  /**
   * Idempotent: a redelivered handoff (after a crashed worker) reuses the
   * existing row instead of queueing the same code twice.
   */
  upsertFromOutbox(input: CreateDeliveryRecord, now: Date): Promise<DeliveryRow>;
  /** Claims due rows with SKIP LOCKED; stale `SENDING` rows are reclaimed. */
  claimDue(
    workerId: string,
    limit: number,
    now: Date,
    leaseSeconds: number,
  ): Promise<DeliveryRow[]>;
  markSent(id: string, providerMessageId: string, now: Date): Promise<void>;
  /**
   * Records a provider failure. `dead` moves the row to its terminal state;
   * otherwise it returns to `PENDING` at `nextAttemptAt`.
   */
  markAttemptFailed(
    id: string,
    error: string,
    dead: boolean,
    nextAttemptAt: Date,
    now: Date,
  ): Promise<void>;
  markSuperseded(id: string, now: Date): Promise<void>;
  findById(id: string): Promise<DeliveryRow | null>;
  /** Newest first, tenant-scoped, keyset paginated on `(created_at, id)`. */
  listByClient(clientId: string, query: DeliveryListQuery): Promise<DeliveryRow[]>;
  /** Counts by status for the ops check; no payload or recipient is read. */
  backlog(): Promise<DeliveryBacklog>;
  /** Deletes at most `limit` terminal deliveries older than `cutoff`. */
  purgeBefore(cutoff: Date, limit: number): Promise<number>;
}

/** Raw SQL (`FOR UPDATE`) returns snake_case columns; normalise them once. */
function mapDeliveryRow(row: Record<string, unknown>): DeliveryRow {
  return {
    id: row.id as string,
    outboxId: row.outbox_id as string,
    verificationId: row.verification_id as string,
    clientId: row.client_id as string,
    provider: row.provider as string,
    payloadEncrypted: row.payload_encrypted as string,
    status: row.status as DeliveryRow['status'],
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    nextAttemptAt: new Date(row.next_attempt_at as string | Date),
    claimedAt: row.claimed_at ? new Date(row.claimed_at as string | Date) : null,
    providerMessageId: (row.provider_message_id as string | null) ?? null,
    lastError: (row.last_error as string | null) ?? null,
    sentAt: row.sent_at ? new Date(row.sent_at as string | Date) : null,
    createdAt: new Date(row.created_at as string | Date),
    updatedAt: new Date(row.updated_at as string | Date),
  };
}

export class DrizzleNotificationRepository implements NotificationRepository {
  constructor(private readonly db: NodePgDatabase) {}

  async upsertFromOutbox(input: CreateDeliveryRecord, now: Date): Promise<DeliveryRow> {
    const inserted = await this.db
      .insert(emailDeliveries)
      .values({
        outboxId: input.outboxId,
        verificationId: input.verificationId,
        clientId: input.clientId,
        provider: input.provider,
        payloadEncrypted: input.payloadEncrypted,
        maxAttempts: input.maxAttempts,
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: now,
      })
      .onConflictDoNothing({ target: emailDeliveries.outboxId })
      .returning();

    const row = inserted[0];

    if (row) {
      return row;
    }

    const existing = await this.db
      .select()
      .from(emailDeliveries)
      .where(eq(emailDeliveries.outboxId, input.outboxId))
      .limit(1);

    const found = existing[0];

    if (!found) {
      throw new Error('Delivery row disappeared while upserting from the outbox');
    }

    return found;
  }

  async claimDue(
    workerId: string,
    limit: number,
    now: Date,
    leaseSeconds: number,
  ): Promise<DeliveryRow[]> {
    const leaseCutoff = new Date(now.getTime() - leaseSeconds * 1000);

    // Raw SQL: FOR UPDATE SKIP LOCKED is not expressible in the query builder.
    // `claimed_by` is not stored; the worker id exists only in log context.
    const result = await this.db.execute(sql`
      with due as (
        select id
        from notification.email_deliveries
        where (status = 'PENDING' and next_attempt_at <= ${now})
           or (status = 'SENDING' and claimed_at < ${leaseCutoff})
        order by next_attempt_at
        limit ${limit}
        for update skip locked
      )
      update notification.email_deliveries as d
      set status = 'SENDING',
          claimed_at = ${now},
          attempts = d.attempts + 1,
          updated_at = ${now}
      from due
      where d.id = due.id
      returning d.*
    `);

    void workerId;

    return result.rows.map(mapDeliveryRow);
  }

  async markSent(id: string, providerMessageId: string, now: Date): Promise<void> {
    await this.db
      .update(emailDeliveries)
      .set({
        status: 'SENT',
        providerMessageId,
        lastError: null,
        sentAt: now,
        updatedAt: now,
      })
      .where(and(eq(emailDeliveries.id, id), eq(emailDeliveries.status, 'SENDING')));
  }

  async markAttemptFailed(
    id: string,
    error: string,
    dead: boolean,
    nextAttemptAt: Date,
    now: Date,
  ): Promise<void> {
    await this.db
      .update(emailDeliveries)
      .set({
        status: dead ? 'DEAD' : 'PENDING',
        lastError: error,
        nextAttemptAt,
        claimedAt: null,
        updatedAt: now,
      })
      .where(and(eq(emailDeliveries.id, id), eq(emailDeliveries.status, 'SENDING')));
  }
  async markSuperseded(id: string, now: Date): Promise<void> {
    await this.db
      .update(emailDeliveries)
      .set({ status: 'SUPERSEDED', updatedAt: now })
      .where(
        and(eq(emailDeliveries.id, id), sql`${emailDeliveries.status} in ('PENDING', 'SENDING')`),
      );
  }

  async findById(id: string): Promise<DeliveryRow | null> {
    const rows = await this.db
      .select()
      .from(emailDeliveries)
      .where(eq(emailDeliveries.id, id))
      .limit(1);

    return rows[0] ?? null;
  }

  async listByClient(clientId: string, query: DeliveryListQuery): Promise<DeliveryRow[]> {
    const filters = [eq(emailDeliveries.clientId, clientId)];

    if (query.before !== undefined) {
      const before = query.before;
      filters.push(
        or(
          lt(emailDeliveries.createdAt, before.createdAt),
          and(eq(emailDeliveries.createdAt, before.createdAt), lt(emailDeliveries.id, before.id)),
        ) ?? sql`false`,
      );
    }

    return this.db
      .select()
      .from(emailDeliveries)
      .where(and(...filters))
      .orderBy(desc(emailDeliveries.createdAt), desc(emailDeliveries.id))
      .limit(query.limit);
  }

  async backlog(): Promise<DeliveryBacklog> {
    const result = await this.db.execute(sql`
      select
        count(*) filter (where status = 'PENDING')::int as pending,
        count(*) filter (where status = 'SENDING')::int as sending,
        count(*) filter (where status = 'DEAD')::int as dead,
        min(next_attempt_at) filter (where status = 'PENDING') as oldest_pending
      from notification.email_deliveries
    `);
    const row = result.rows[0] as
      | { pending: number; sending: number; dead: number; oldest_pending: string | null }
      | undefined;

    return {
      pending: Number(row?.pending ?? 0),
      sending: Number(row?.sending ?? 0),
      dead: Number(row?.dead ?? 0),
      oldestPendingAt: row?.oldest_pending ? new Date(row.oldest_pending) : null,
    };
  }

  async purgeBefore(cutoff: Date, limit: number): Promise<number> {
    const rows = await this.db
      .delete(emailDeliveries)
      .where(
        inArray(
          emailDeliveries.id,
          this.db
            .select({ id: emailDeliveries.id })
            .from(emailDeliveries)
            .where(
              and(
                lt(emailDeliveries.createdAt, cutoff),
                inArray(emailDeliveries.status, [...TERMINAL_STATUSES]),
              ),
            )
            .orderBy(emailDeliveries.createdAt)
            .limit(limit),
        ),
      )
      .returning({ id: emailDeliveries.id });

    return rows.length;
  }
}
