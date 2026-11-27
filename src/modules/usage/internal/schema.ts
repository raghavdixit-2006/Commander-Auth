import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgSchema, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import type { UsageEventType } from '../../../platform/usage.js';

export const usageSchema = pgSchema('usage');

/**
 * Append-only event log. It is deliberately denormalised (no joins to other
 * modules) so usage queries stay inside this schema and the log survives
 * verification retention policies.
 */
export const usageEvents = usageSchema.table(
  'events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id').notNull(),
    type: varchar('type', { length: 32 }).notNull().$type<UsageEventType>(),
    verificationId: uuid('verification_id'),
    metadata: jsonb('metadata').$type<Record<string, string>>(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'usage_events_type_check',
      sql`${table.type} in ('otp.generated', 'otp.resent', 'otp.verified', 'email.sent', 'email.failed')`,
    ),
    index('usage_events_client_time_idx').on(table.clientId, table.occurredAt),
    index('usage_events_type_time_idx').on(table.type, table.occurredAt),
    index('usage_events_verification_idx').on(table.verificationId),
  ],
);

export type UsageEventRow = typeof usageEvents.$inferSelect;
export type NewUsageEventRow = typeof usageEvents.$inferInsert;
