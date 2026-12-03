CREATE SCHEMA "usage";
--> statement-breakpoint
CREATE TABLE "usage"."events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"type" varchar(32) NOT NULL,
	"verification_id" uuid,
	"metadata" jsonb,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_events_type_check" CHECK ("usage"."events"."type" in ('otp.generated', 'otp.resent', 'otp.verified', 'email.sent', 'email.failed'))
);
--> statement-breakpoint
CREATE INDEX "usage_events_client_time_idx" ON "usage"."events" USING btree ("client_id","occurred_at");--> statement-breakpoint
CREATE INDEX "usage_events_type_time_idx" ON "usage"."events" USING btree ("type","occurred_at");--> statement-breakpoint
CREATE INDEX "usage_events_verification_idx" ON "usage"."events" USING btree ("verification_id");