CREATE TABLE "auth_console_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"kind" text NOT NULL,
	"console_kind" text NOT NULL,
	"user_id" text NOT NULL,
	"principal_id" text,
	"intent" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"spent_at" timestamp with time zone,
	CONSTRAINT "auth_console_links_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "partners_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"added_by" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" text
);

--> statement-breakpoint
CREATE TABLE "partners_partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"house" boolean DEFAULT false NOT NULL,
	"broadcasts_enabled" boolean DEFAULT false NOT NULL,
	"payments_visible" boolean DEFAULT false NOT NULL,
	"api_enabled" boolean DEFAULT false NOT NULL,
	"landing_builder" boolean DEFAULT false NOT NULL,
	"bots_enabled" boolean DEFAULT false NOT NULL,
	"max_links" integer,
	"max_domains" integer,
	"max_integrations" integer,
	"max_postbacks" integer,
	"landing_generations_per_day" integer,
	"broadcasts_per_day" integer,
	"api_light_per_hour" integer,
	"api_heavy_per_hour" integer,
	"api_write_per_hour" integer,
	"payout_model" text DEFAULT 'off' NOT NULL,
	"share_bp" integer DEFAULT 0 NOT NULL,
	"cpa_rule" text DEFAULT 'each' NOT NULL,
	"payout_days" integer DEFAULT 30 NOT NULL,
	"cpa_hold_days" integer DEFAULT 0 NOT NULL,
	"min_request_minor" bigint,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"payout_rail" text,
	"payout_address" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "partners_partners_payout_days" CHECK (payout_days >= 7),
	CONSTRAINT "partners_partners_share_bp" CHECK (share_bp between 0 and 10000),
	CONSTRAINT "partners_partners_status" CHECK (status in ('active', 'inactive', 'removed'))
);

--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "console_kind" text;
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "principal_id" text;
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "idle_ms" integer;
--> statement-breakpoint
CREATE INDEX "auth_console_links_tenant_id_index" ON "auth_console_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "auth_console_links_tenant_id_user_id_index" ON "auth_console_links" USING btree ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX "auth_console_links_expires_at_index" ON "auth_console_links" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX "partners_members_tenant_id_index" ON "partners_members" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_members_user_live" ON "partners_members" USING btree ("tenant_id","user_id") WHERE removed_at is null;
--> statement-breakpoint
CREATE INDEX "partners_members_partner" ON "partners_members" USING btree ("partner_id","added_at");
--> statement-breakpoint
CREATE INDEX "partners_partners_tenant_id_index" ON "partners_partners" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_partners_slug_live" ON "partners_partners" USING btree ("tenant_id","slug") WHERE status <> 'removed';
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_partners_owner_live" ON "partners_partners" USING btree ("tenant_id","owner_id") WHERE status <> 'removed';
--> statement-breakpoint
CREATE INDEX "partners_partners_tenant_status" ON "partners_partners" USING btree ("tenant_id","status");
--> statement-breakpoint
CREATE INDEX "auth_sessions_console_kind_principal_id_index" ON "auth_sessions" USING btree ("console_kind","principal_id");
