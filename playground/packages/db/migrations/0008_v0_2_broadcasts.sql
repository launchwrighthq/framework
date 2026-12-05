-- Campaigns moved to broadcasts. As modules/telegram/CHANGELOG.md says, the old table goes only when it is empty.
DO $$
BEGIN
	IF to_regclass('telegram_broadcasts') IS NOT NULL THEN
		IF NOT EXISTS (SELECT 1 FROM telegram_broadcasts) THEN
			DROP TABLE "telegram_broadcasts" CASCADE;
		ELSE
			RAISE EXCEPTION 'telegram.broadcasts.not_empty: table telegram_broadcasts holds rows, so it stays. Copy the rows you need to broadcasts_campaigns, delete them, then migrate again.';
		END IF;
	END IF;
END $$;
--> statement-breakpoint
CREATE TABLE "broadcasts_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"channels" jsonb NOT NULL,
	"audience" jsonb NOT NULL,
	"words" jsonb NOT NULL,
	"abtest" text,
	"group_words" jsonb,
	"send_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"cursor" text,
	"expanded_at" timestamp with time zone,
	"next_at" timestamp with time zone,
	"recipient_count" integer DEFAULT 0 NOT NULL,
	"queued_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "broadcasts_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"group_name" text,
	"locale" text NOT NULL,
	"reached" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "broadcasts_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"channels" jsonb NOT NULL,
	"words" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "broadcasts_recipients" ADD CONSTRAINT "broadcasts_recipients_campaign_id_broadcasts_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "broadcasts_campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "broadcasts_campaigns_tenant_id_index" ON "broadcasts_campaigns" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "broadcasts_campaigns_tenant_id_state_created_at_index" ON "broadcasts_campaigns" USING btree ("tenant_id","state","created_at");
--> statement-breakpoint
CREATE INDEX "broadcasts_campaigns_state_send_at_index" ON "broadcasts_campaigns" USING btree ("state","send_at");
--> statement-breakpoint
CREATE INDEX "broadcasts_recipients_tenant_id_index" ON "broadcasts_recipients" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "broadcasts_recipients_campaign_id_user_id_index" ON "broadcasts_recipients" USING btree ("campaign_id","user_id");
--> statement-breakpoint
CREATE INDEX "broadcasts_recipients_user_id_index" ON "broadcasts_recipients" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "broadcasts_templates_tenant_id_index" ON "broadcasts_templates" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "broadcasts_templates_tenant_id_name_key_index" ON "broadcasts_templates" USING btree ("tenant_id","name_key");
