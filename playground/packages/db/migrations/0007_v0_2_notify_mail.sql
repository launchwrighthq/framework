CREATE TABLE "mail_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"recipient" text NOT NULL,
	"dedupe_key" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"message_id" text,
	"driver" text,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "mail_suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"reason" text NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "notify_mutes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"type" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "notify_subscriptions" ALTER COLUMN "user_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "notify_deliveries" ADD COLUMN "source_kind" text DEFAULT 'instant' NOT NULL;
--> statement-breakpoint
ALTER TABLE "notify_deliveries" ADD COLUMN "capped" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "notify_deliveries" ADD COLUMN "campaign_id" uuid;
--> statement-breakpoint
ALTER TABLE "notify_deliveries" ADD COLUMN "open_mark" text;
--> statement-breakpoint
ALTER TABLE "notify_deliveries" ADD COLUMN "opened_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "notify_deliveries" ADD COLUMN "conversion" text;
--> statement-breakpoint
ALTER TABLE "notify_deliveries" ADD COLUMN "converted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "notify_subscriptions" ADD COLUMN "visitor_id" uuid;
--> statement-breakpoint
ALTER TABLE "notify_subscriptions" ADD COLUMN "device_id" uuid;
--> statement-breakpoint
CREATE INDEX "mail_outbox_tenant_id_index" ON "mail_outbox" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "mail_outbox_dedupe_key_index" ON "mail_outbox" USING btree ("dedupe_key");
--> statement-breakpoint
CREATE INDEX "mail_outbox_state_available_at_index" ON "mail_outbox" USING btree ("state","available_at");
--> statement-breakpoint
CREATE INDEX "mail_outbox_created_at_index" ON "mail_outbox" USING btree ("created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "mail_suppressions_address_index" ON "mail_suppressions" USING btree ("address");
--> statement-breakpoint
CREATE UNIQUE INDEX "notify_mutes_user_id_type_subject_index" ON "notify_mutes" USING btree ("user_id","type","subject");
--> statement-breakpoint
CREATE INDEX "notify_deliveries_user_id_capped_available_at_index" ON "notify_deliveries" USING btree ("user_id","capped","available_at");
--> statement-breakpoint
CREATE INDEX "notify_deliveries_campaign_id_index" ON "notify_deliveries" USING btree ("campaign_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "notify_deliveries_open_mark_index" ON "notify_deliveries" USING btree ("open_mark");
--> statement-breakpoint
CREATE INDEX "notify_deliveries_type_created_at_index" ON "notify_deliveries" USING btree ("type","created_at");
--> statement-breakpoint
CREATE INDEX "notify_subscriptions_visitor_id_index" ON "notify_subscriptions" USING btree ("visitor_id");
--> statement-breakpoint
CREATE INDEX "notify_subscriptions_device_id_index" ON "notify_subscriptions" USING btree ("device_id");
