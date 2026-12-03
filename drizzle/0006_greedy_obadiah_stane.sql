CREATE SCHEMA "accounts";
--> statement-breakpoint
CREATE SCHEMA "projects";
--> statement-breakpoint
CREATE TABLE "accounts"."memberships" (
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"role" varchar(16) DEFAULT 'MEMBER' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_user_id_client_id_pk" PRIMARY KEY("user_id","client_id"),
	CONSTRAINT "memberships_role_check" CHECK ("accounts"."memberships"."role" in ('OWNER', 'ADMIN', 'MEMBER'))
);
--> statement-breakpoint
CREATE TABLE "accounts"."sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"active_client_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "accounts"."users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"email_normalized" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"email_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects"."projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"allowed_origins" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_auth"."api_keys" ADD COLUMN "project_id" uuid;--> statement-breakpoint
CREATE INDEX "memberships_client_idx" ON "accounts"."memberships" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_idx" ON "accounts"."sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "accounts"."sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "accounts"."sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_normalized_idx" ON "accounts"."users" USING btree ("email_normalized");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_client_name_idx" ON "projects"."projects" USING btree ("client_id","name");--> statement-breakpoint
CREATE INDEX "projects_client_idx" ON "projects"."projects" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "api_keys_project_idx" ON "app_auth"."api_keys" USING btree ("project_id");