import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { MembershipRole } from '../../../platform/auth-context.js';

/** One Postgres schema per module. Nothing outside `modules/accounts` reads it. */
export const accountsSchema = pgSchema('accounts');

/**
 * A person who can sign in to the console. The email is stored twice: as the
 * user typed it, and normalized for lookups and the unique constraint.
 */
export const users = accountsSchema.table(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    emailNormalized: text('email_normalized').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('users_email_normalized_idx').on(table.emailNormalized)],
);

/**
 * A signed-in browser. Only the SHA-256 of the cookie value is stored, so a
 * database leak does not hand out live sessions.
 *
 * `active_client_id` is the organization the session is currently acting as.
 * Switching organizations updates this one row, which means a switch applies
 * to every tab in that browser.
 */
export const sessions = accountsSchema.table(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    activeClientId: uuid('active_client_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_idx').on(table.tokenHash),
    index('sessions_user_idx').on(table.userId),
    index('sessions_expires_idx').on(table.expiresAt),
  ],
);

/**
 * Which user belongs to which organization, and with what role.
 *
 * `client_id` is a value, not a foreign key: organizations are owned by the
 * clients module, and accounts must not depend on its tables.
 */
export const memberships = accountsSchema.table(
  'memberships',
  {
    userId: uuid('user_id').notNull(),
    clientId: uuid('client_id').notNull(),
    role: varchar('role', { length: 16 }).notNull().default('MEMBER').$type<MembershipRole>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.clientId] }),
    index('memberships_client_idx').on(table.clientId),
    check('memberships_role_check', sql`${table.role} in ('OWNER', 'ADMIN', 'MEMBER')`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type SessionRow = typeof sessions.$inferSelect;
export type MembershipRow = typeof memberships.$inferSelect;
