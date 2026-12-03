import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { DeliveryPayload } from '../../../platform/delivery.js';

/** One Postgres schema per module. Nothing outside `modules/otp` reads it. */
export const otpSchema = pgSchema('otp');

export const VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'EXPIRED', 'INVALIDATED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/**
 * Durable record of every challenge. The code itself is never stored here —
 * only its HMAC lives (briefly) in Redis, and the outbox holds an encrypted
 * copy for the delivery worker.
 *
 * `client_id` is a value, not a foreign key: clients are owned by another
 * module.
 */
export const verifications = otpSchema.table(
  'verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id').notNull(),
    email: text('email').notNull(),
    emailNormalized: text('email_normalized').notNull(),
    status: varchar('status', { length: 16 })
      .notNull()
      .default('PENDING')
      .$type<VerificationStatus>(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    resendCount: integer('resend_count').notNull().default(0),
    hmacVersion: integer('hmac_version').notNull().default(1),
    metadata: jsonb('metadata').$type<Record<string, string>>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'verifications_status_check',
      sql`${table.status} in ('PENDING', 'VERIFIED', 'EXPIRED', 'INVALIDATED')`,
    ),
    check(
      'verifications_attempts_check',
      sql`${table.attempts} >= 0 and ${table.attempts} <= ${table.maxAttempts}`,
    ),
    check('verifications_resend_count_check', sql`${table.resendCount} >= 0`),
    index('verifications_client_idx').on(table.clientId, table.createdAt),
    index('verifications_expiry_idx').on(table.status, table.expiresAt),
  ],
);

export const OUTBOX_STATUSES = [
  'PENDING',
  'CLAIMED',
  'SENT',
  'FAILED',
  'DEAD',
  'SUPERSEDED',
] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

/**
 * Transactional outbox. The row is committed in the same transaction as the
 * verification, so a crash cannot lose an email. `payload_encrypted` is an
 * AES-256-GCM envelope containing the recipient and the plaintext code — it
 * is decrypted only by the delivery worker, never logged.
 */
export const otpOutbox = otpSchema.table(
  'otp_outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    verificationId: uuid('verification_id').notNull(),
    eventType: varchar('event_type', { length: 32 }).notNull().default('otp.send'),
    payloadEncrypted: text('payload_encrypted').notNull(),
    status: varchar('status', { length: 16 }).notNull().default('PENDING').$type<OutboxStatus>(),
    attempts: integer('attempts').notNull().default(0),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    claimedBy: text('claimed_by'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'otp_outbox_status_check',
      sql`${table.status} in ('PENDING', 'CLAIMED', 'SENT', 'FAILED', 'DEAD', 'SUPERSEDED')`,
    ),
    check('otp_outbox_attempts_check', sql`${table.attempts} >= 0`),
    index('otp_outbox_pending_idx').on(table.status, table.availableAt),
    index('otp_outbox_verification_idx').on(table.verificationId),
  ],
);

/**
 * Optional `Idempotency-Key` replay cache for generate/resend. It lives in the
 * OTP schema because only this module consumes it. A row is claimed before
 * the work runs, then completed with the serialized response; a retry with the
 * same key and request hash replays that response instead of sending again.
 */
export const idempotencyKeys = otpSchema.table(
  'idempotency_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id').notNull(),
    key: varchar('key', { length: 128 }).notNull(),
    /** SHA-256 of the canonical request; a different hash is a 409. */
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    /** Null while the first request is still in flight. */
    response: jsonb('response').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('idempotency_keys_client_key_idx').on(table.clientId, table.key),
    index('idempotency_keys_expiry_idx').on(table.expiresAt),
  ],
);

export type VerificationRow = typeof verifications.$inferSelect;
export type NewVerificationRow = typeof verifications.$inferInsert;
export type OutboxRow = typeof otpOutbox.$inferSelect;
export type IdempotencyRow = typeof idempotencyKeys.$inferSelect;

/** The code is always six digits; the verifier rejects any other shape early. */
export const OTP_CODE_PATTERN = /^\d{6}$/;

export const generateOtpInputSchema = z.object({
  email: z.preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.email()),
  metadata: z.record(z.string(), z.string()).optional(),
});

export type GenerateOtpInput = z.infer<typeof generateOtpInputSchema>;

export const resendOtpInputSchema = z.object({
  verificationId: z.uuid(),
});

export type ResendOtpInput = z.infer<typeof resendOtpInputSchema>;

export const verifyOtpInputSchema = z.object({
  verificationId: z.uuid(),
  code: z.string().regex(OTP_CODE_PATTERN, 'The code must be exactly 6 digits'),
});

export type VerifyOtpInput = z.infer<typeof verifyOtpInputSchema>;

/** Wire shape for every OTP response. Derived from the row, never stored. */
export interface VerificationView {
  id: string;
  status: VerificationStatus;
  attempts: number;
  maxAttempts: number;
  resendCount: number;
  expiresAt: string;
  verifiedAt: string | null;
  createdAt: string;
}

/**
 * List projection for the tenant dashboard. Includes the recipient address,
 * which the single-verification view deliberately omits.
 */
export interface VerificationListItem extends VerificationView {
  email: string;
}

/** Decrypted outbox payload. Consumed by the notification worker. */
export type OtpDeliveryPayload = DeliveryPayload;
