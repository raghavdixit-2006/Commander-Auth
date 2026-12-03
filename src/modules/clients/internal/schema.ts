import { sql } from 'drizzle-orm';
import { check, index, pgSchema, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { z } from 'zod';

/**
 * One Postgres schema per module. Nothing outside this module may query
 * `clients.*`; cross-module access goes through the public interface.
 */
export const clientsSchema = pgSchema('clients');

export const CLIENT_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const clients = clientsSchema.table(
  'clients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyName: text('company_name').notNull(),
    email: text('email').notNull(),
    emailNormalized: text('email_normalized').notNull().unique(),
    status: varchar('status', { length: 16 }).notNull().default('ACTIVE').$type<ClientStatus>(),
    displayName: text('display_name'),
    logoUrl: text('logo_url'),
    brandColor: varchar('brand_color', { length: 7 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('clients_status_check', sql`${table.status} in ('ACTIVE', 'SUSPENDED')`),
    check(
      'clients_brand_color_check',
      sql`${table.brandColor} is null or ${table.brandColor} ~ '^#[0-9A-Fa-f]{6}$'`,
    ),
    check(
      'clients_logo_url_check',
      sql`${table.logoUrl} is null or ${table.logoUrl} ~ '^https://'`,
    ),
    index('clients_status_idx').on(table.status),
  ],
);

export type Client = typeof clients.$inferSelect;
export type NewClient = typeof clients.$inferInsert;

/** Shape returned by the public interface. Dates are ISO strings, not Date objects. */
export const clientProfileSchema = z.object({
  id: z.uuid(),
  companyName: z.string(),
  email: z.email(),
  status: z.enum(CLIENT_STATUSES),
  displayName: z.string().nullable(),
  logoUrl: z.url().nullable(),
  brandColor: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type ClientProfile = z.infer<typeof clientProfileSchema>;

export const createClientInputSchema = z.object({
  companyName: z.string().trim().min(1).max(200),
  email: z.preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.email()),
  displayName: z.string().trim().min(1).max(100).optional(),
  logoUrl: z
    .url()
    .refine((value) => value.startsWith('https://'), 'Logo URL must use HTTPS')
    .optional(),
  brandColor: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Brand color must be a hex value like #1A2B3C')
    .optional(),
});

export type CreateClientInput = z.infer<typeof createClientInputSchema>;

/**
 * Branding update for the authenticated tenant. `null` clears a field, while
 * an omitted key leaves it unchanged.
 */
export const updateClientProfileInputSchema = z
  .object({
    displayName: z.string().trim().min(1).max(100).nullable().optional(),
    logoUrl: z
      .url()
      .refine((value) => value.startsWith('https://'), 'Logo URL must use HTTPS')
      .nullable()
      .optional(),
    brandColor: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/, 'Brand color must be a hex value like #1A2B3C')
      .nullable()
      .optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: 'At least one field must be provided.',
  });

export type UpdateClientProfileInput = z.infer<typeof updateClientProfileInputSchema>;
