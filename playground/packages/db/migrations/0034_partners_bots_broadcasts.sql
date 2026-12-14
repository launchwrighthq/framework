CREATE TABLE "partners_bot_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"bot_id" uuid NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_bot_readers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bot_id" uuid NOT NULL,
	"tg_user_id" text NOT NULL,
	"user_id" uuid,
	"link_id" uuid,
	"click_id" text,
	"first_started_at" timestamp with time zone,
	"last_started_at" timestamp with time zone,
	"blocked_at" timestamp with time zone,
	"launched_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "partners_bot_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"max_bots" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_bots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"state" text DEFAULT 'requested' NOT NULL,
	"name" text NOT NULL,
	"suggested_username" text NOT NULL,
	"welcome_text" text,
	"welcome_button" text,
	"art" jsonb,
	"note" text,
	"lease_id" uuid,
	"telegram_bot_id" text,
	"username" text,
	"link_id" uuid,
	"reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	CONSTRAINT "partners_bots_state" CHECK (state in ('requested', 'approved', 'active', 'suspended', 'rejected', 'withdrawn', 'deleted'))
);

--> statement-breakpoint
CREATE TABLE "partners_broadcast_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"draft" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_broadcasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"draft" jsonb NOT NULL,
	"request_id" uuid,
	"reach" integer,
	"reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requested_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	CONSTRAINT "partners_broadcasts_state" CHECK (state in ('draft', 'requested', 'rejected', 'approved'))
);

--> statement-breakpoint
CREATE TABLE "telegram_leases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"suggested_username" text,
	"bot_id" bigint,
	"state" text DEFAULT 'waiting' NOT NULL,
	"creating_by" bigint,
	"creating_at" timestamp with time zone,
	"steps" jsonb,
	"version" integer DEFAULT 0 NOT NULL,
	"link_ref" text,
	"activated_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "broadcasts_campaigns" ADD COLUMN "sender" text;
--> statement-breakpoint
ALTER TABLE "telegram_bots" ADD COLUMN "first_name" text;
--> statement-breakpoint
ALTER TABLE "telegram_bots" ADD COLUMN "synced_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX "partners_bot_links_tenant_id_index" ON "partners_bot_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_bot_links_link" ON "partners_bot_links" USING btree ("link_id");
--> statement-breakpoint
CREATE INDEX "partners_bot_links_bot" ON "partners_bot_links" USING btree ("bot_id");
--> statement-breakpoint
CREATE INDEX "partners_bot_readers_tenant_id_index" ON "partners_bot_readers" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_bot_readers_reader" ON "partners_bot_readers" USING btree ("bot_id","tg_user_id");
--> statement-breakpoint
CREATE INDEX "partners_bot_readers_bot" ON "partners_bot_readers" USING btree ("bot_id","first_started_at");
--> statement-breakpoint
CREATE INDEX "partners_bot_terms_tenant_id_index" ON "partners_bot_terms" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_bot_terms_partner" ON "partners_bot_terms" USING btree ("partner_id");
--> statement-breakpoint
CREATE INDEX "partners_bots_tenant_id_index" ON "partners_bots" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_bots_partner" ON "partners_bots" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_bots_lease" ON "partners_bots" USING btree ("lease_id") WHERE lease_id is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_bots_link" ON "partners_bots" USING btree ("link_id") WHERE link_id is not null;
--> statement-breakpoint
CREATE INDEX "partners_bots_telegram" ON "partners_bots" USING btree ("telegram_bot_id") WHERE telegram_bot_id is not null;
--> statement-breakpoint
CREATE INDEX "partners_broadcast_templates_tenant_id_index" ON "partners_broadcast_templates" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_broadcast_templates_name" ON "partners_broadcast_templates" USING btree ("partner_id","name_key");
--> statement-breakpoint
CREATE INDEX "partners_broadcasts_tenant_id_index" ON "partners_broadcasts" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_broadcasts_partner" ON "partners_broadcasts" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_broadcasts_campaign" ON "partners_broadcasts" USING btree ("campaign_id");
--> statement-breakpoint
CREATE INDEX "telegram_leases_tenant_id_index" ON "telegram_leases" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_leases_live_bot" ON "telegram_leases" USING btree ("bot_id") WHERE state in ('attached', 'active');
--> statement-breakpoint
CREATE INDEX "telegram_leases_tenant_id_owner_kind_owner_id_index" ON "telegram_leases" USING btree ("tenant_id","owner_kind","owner_id");
--> statement-breakpoint
CREATE INDEX "telegram_leases_tenant_id_state_index" ON "telegram_leases" USING btree ("tenant_id","state");
