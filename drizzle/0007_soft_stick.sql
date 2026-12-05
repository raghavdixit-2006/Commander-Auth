CREATE TABLE "accounts"."oauth_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" varchar(24) NOT NULL,
	"provider_user_id" text NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_accounts_provider_check" CHECK ("accounts"."oauth_accounts"."provider" in ('google', 'github'))
);
--> statement-breakpoint
CREATE TABLE "accounts"."pending_signups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"email_normalized" text NOT NULL,
	"name" text NOT NULL,
	"company_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"resend_count" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_signups_attempts_check" CHECK ("accounts"."pending_signups"."attempts" >= 0 and "accounts"."pending_signups"."attempts" <= "accounts"."pending_signups"."max_attempts"),
	CONSTRAINT "pending_signups_resend_count_check" CHECK ("accounts"."pending_signups"."resend_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "accounts"."users" ALTER COLUMN "password_hash" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_accounts_provider_user_idx" ON "accounts"."oauth_accounts" USING btree ("provider","provider_user_id");--> statement-breakpoint
CREATE INDEX "oauth_accounts_user_idx" ON "accounts"."oauth_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "pending_signups_email_idx" ON "accounts"."pending_signups" USING btree ("email_normalized");--> statement-breakpoint
CREATE INDEX "pending_signups_expires_idx" ON "accounts"."pending_signups" USING btree ("expires_at");