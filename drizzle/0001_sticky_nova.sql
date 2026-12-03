CREATE SCHEMA "app_auth";
--> statement-breakpoint
CREATE TABLE "app_auth"."api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"public_identifier" varchar(16) NOT NULL,
	"key_hash" text NOT NULL,
	"pepper_version" integer DEFAULT 1 NOT NULL,
	"environment" varchar(8) DEFAULT 'live' NOT NULL,
	"label" text,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_keys_public_identifier_unique" UNIQUE("public_identifier"),
	CONSTRAINT "api_keys_environment_check" CHECK ("app_auth"."api_keys"."environment" in ('live', 'test'))
);
--> statement-breakpoint
CREATE INDEX "api_keys_client_idx" ON "app_auth"."api_keys" USING btree ("client_id");