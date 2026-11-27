CREATE SCHEMA "notification";
--> statement-breakpoint
CREATE TABLE "notification"."email_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"outbox_id" uuid NOT NULL,
	"verification_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"provider" varchar(32) NOT NULL,
	"payload_encrypted" text NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"provider_message_id" text,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_deliveries_outbox_id_unique" UNIQUE("outbox_id"),
	CONSTRAINT "email_deliveries_status_check" CHECK ("notification"."email_deliveries"."status" in ('PENDING', 'SENDING', 'SENT', 'DEAD', 'SUPERSEDED')),
	CONSTRAINT "email_deliveries_attempts_check" CHECK ("notification"."email_deliveries"."attempts" >= 0)
);
--> statement-breakpoint
CREATE INDEX "email_deliveries_due_idx" ON "notification"."email_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "email_deliveries_verification_idx" ON "notification"."email_deliveries" USING btree ("verification_id");--> statement-breakpoint
CREATE INDEX "email_deliveries_client_idx" ON "notification"."email_deliveries" USING btree ("client_id","created_at");