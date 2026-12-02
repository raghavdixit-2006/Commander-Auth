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
import type { ApiKeyEnvironment } from './keys.js';

export const authSchema = pgSchema('app_auth');

/**
 * `client_id` is a value, not a foreign key. Clients are owned by the clients
 * module; auth must not depend on that module's tables.
 */
export const apiKeys = authSchema.table(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id').notNull(),
    /**
     * The project this key belongs to. Nullable because keys created before
     * projects existed, and keys created by the CLI, are tenant-wide.
     */
    projectId: uuid('project_id'),
    publicIdentifier: varchar('public_identifier', { length: 16 }).notNull().unique(),
    keyHash: text('key_hash').notNull(),
    pepperVersion: integer('pepper_version').notNull().default(1),
    environment: varchar('environment', { length: 8 })
      .notNull()
      .default('live')
      .$type<ApiKeyEnvironment>(),
    label: text('label'),
    scopes: text('scopes').array().notNull().$type<string[]>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('api_keys_environment_check', sql`${table.environment} in ('live', 'test')`),
    index('api_keys_client_idx').on(table.clientId),
    index('api_keys_project_idx').on(table.projectId),
  ],
);

export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type NewApiKeyRow = typeof apiKeys.$inferInsert;
