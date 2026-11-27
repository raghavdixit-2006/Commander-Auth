CREATE SCHEMA "clients";
--> statement-breakpoint
CREATE TABLE "clients"."clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_name" text NOT NULL,
	"email" text NOT NULL,
	"email_normalized" text NOT NULL,
	"status" varchar(16) DEFAULT 'ACTIVE' NOT NULL,
	"display_name" text,
	"logo_url" text,
	"brand_color" varchar(7),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_email_normalized_unique" UNIQUE("email_normalized"),
	CONSTRAINT "clients_status_check" CHECK ("clients"."clients"."status" in ('ACTIVE', 'SUSPENDED')),
	CONSTRAINT "clients_brand_color_check" CHECK ("clients"."clients"."brand_color" is null or "clients"."clients"."brand_color" ~ '^#[0-9A-Fa-f]{6}$'),
	CONSTRAINT "clients_logo_url_check" CHECK ("clients"."clients"."logo_url" is null or "clients"."clients"."logo_url" ~ '^https://')
);
--> statement-breakpoint
CREATE INDEX "clients_status_idx" ON "clients"."clients" USING btree ("status");