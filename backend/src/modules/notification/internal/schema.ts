import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * One Postgres schema per module. The notification module owns delivery state
 * and the provider retry loop; it never reads `otp.*` directly.
 */
export const notificationSchema = pgSchema('notification');

export const DELIVERY_STATUSES = ['PENDING', 'SENDING', 'SENT', 'DEAD', 'SUPERSEDED'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/**
 * One row per outbox handoff. `payload_encrypted` is a copy of the outbox
 * ciphertext, so a provider retry does not depend on the OTP module or its
 * retention policy. It is decrypted only in memory, immediately before send.
 *
 * `outbox_id` is a value, not a foreign key: the OTP schema is another
 * module's data.
 */
export const emailDeliveries = notificationSchema.table(
  'email_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    outboxId: uuid('outbox_id').notNull().unique(),
    verificationId: uuid('verification_id').notNull(),
    clientId: uuid('client_id').notNull(),
    provider: varchar('provider', { length: 32 }).notNull(),
    payloadEncrypted: text('payload_encrypted').notNull(),
    status: varchar('status', { length: 16 }).notNull().default('PENDING').$type<DeliveryStatus>(),
    /** Incremented when a worker claims the row, before the provider call. */
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    providerMessageId: text('provider_message_id'),
    lastError: text('last_error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'email_deliveries_status_check',
      sql`${table.status} in ('PENDING', 'SENDING', 'SENT', 'DEAD', 'SUPERSEDED')`,
    ),
    check('email_deliveries_attempts_check', sql`${table.attempts} >= 0`),
    index('email_deliveries_due_idx').on(table.status, table.nextAttemptAt),
    index('email_deliveries_verification_idx').on(table.verificationId),
    index('email_deliveries_client_idx').on(table.clientId, table.createdAt),
  ],
);

export type DeliveryRow = typeof emailDeliveries.$inferSelect;
export type NewDeliveryRow = typeof emailDeliveries.$inferInsert;
