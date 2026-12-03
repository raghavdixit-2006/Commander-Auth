import { sql } from 'drizzle-orm';
import { index, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** One Postgres schema per module. Nothing outside `modules/projects` reads it. */
export const projectsSchema = pgSchema('projects');

/**
 * A project groups API keys and the browser origins allowed to use them.
 *
 * `client_id` is a value, not a foreign key: organizations are owned by the
 * clients module, and projects must not depend on its tables.
 */
export const projects = projectsSchema.table(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id').notNull(),
    name: text('name').notNull(),
    allowedOrigins: text('allowed_origins').array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('projects_client_name_idx').on(table.clientId, table.name),
    index('projects_client_idx').on(table.clientId),
  ],
);

export type ProjectRow = typeof projects.$inferSelect;
