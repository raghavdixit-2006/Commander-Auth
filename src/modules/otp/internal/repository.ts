import { and, eq, gt, lt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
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

export interface RotateForResendRecord {
  id: string;
  clientId: string;
  now: Date;
  expiresAt: Date;
  maxResends: number;
  outboxPayloadEncrypted: string;
}

export interface OtpRepository {
  /** Verification and outbox row commit together or not at all. */
  createWithOutbox(input: CreateVerificationRecord): Promise<VerificationRow>;
  findById(id: string, clientId: string): Promise<VerificationRow | null>;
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
        .where(and(eq(otpOutbox.verificationId, id), eq(otpOutbox.status, 'PENDING')));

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
        .where(and(eq(otpOutbox.verificationId, input.id), eq(otpOutbox.status, 'PENDING')));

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
}
