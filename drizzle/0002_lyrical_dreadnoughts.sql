CREATE SCHEMA "otp";
--> statement-breakpoint
CREATE TABLE "otp"."otp_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"verification_id" uuid NOT NULL,
	"event_type" varchar(32) DEFAULT 'otp.send' NOT NULL,
	"payload_encrypted" text NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"claimed_by" text,
	"sent_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "otp_outbox_status_check" CHECK ("otp"."otp_outbox"."status" in ('PENDING', 'CLAIMED', 'SENT', 'FAILED', 'DEAD', 'SUPERSEDED')),
	CONSTRAINT "otp_outbox_attempts_check" CHECK ("otp"."otp_outbox"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "otp"."verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"email" text NOT NULL,
	"email_normalized" text NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"resend_count" integer DEFAULT 0 NOT NULL,
	"hmac_version" integer DEFAULT 1 NOT NULL,
	"metadata" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verifications_status_check" CHECK ("otp"."verifications"."status" in ('PENDING', 'VERIFIED', 'EXPIRED', 'INVALIDATED')),
	CONSTRAINT "verifications_attempts_check" CHECK ("otp"."verifications"."attempts" >= 0 and "otp"."verifications"."attempts" <= "otp"."verifications"."max_attempts"),
	CONSTRAINT "verifications_resend_count_check" CHECK ("otp"."verifications"."resend_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "otp_outbox_pending_idx" ON "otp"."otp_outbox" USING btree ("status","available_at");--> statement-breakpoint
CREATE INDEX "otp_outbox_verification_idx" ON "otp"."otp_outbox" USING btree ("verification_id");--> statement-breakpoint
CREATE INDEX "verifications_client_idx" ON "otp"."verifications" USING btree ("client_id","created_at");--> statement-breakpoint
CREATE INDEX "verifications_expiry_idx" ON "otp"."verifications" USING btree ("status","expires_at");