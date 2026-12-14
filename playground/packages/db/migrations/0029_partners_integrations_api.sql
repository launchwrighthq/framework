CREATE TABLE "partners_api_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"kind" text NOT NULL,
	"hash" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"spent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partners_api_confirmations_kind" CHECK (kind in ('code', 'preview'))
);

--> statement-breakpoint
CREATE TABLE "partners_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"name" text NOT NULL,
	"access" text DEFAULT 'read' NOT NULL,
	"prefix" text NOT NULL,
	"hash" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partners_api_keys_access" CHECK (access in ('read', 'write'))
);

--> statement-breakpoint
CREATE TABLE "partners_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"fact_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"postback_id" uuid,
	"event" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_status" integer,
	"last_error" text,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"lease_until" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"dead_at" timestamp with time zone,
	"closed_reason" text,
	"test" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_delivery_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"n" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"status" integer,
	"took_ms" integer,
	"error" text,
	"request" jsonb,
	"response_headers" jsonb,
	"response_body" text
);

--> statement-breakpoint
CREATE TABLE "partners_delivery_pauses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_integration_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"goal_id" uuid NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_integration_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"link_id" uuid NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_integrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"all_links" boolean DEFAULT true NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"credential" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "partners_integrations_type" CHECK (type in ('postbacks', 'meta', 'tiktok', 'google', 'test'))
);

--> statement-breakpoint
CREATE TABLE "partners_postbacks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"method" text NOT NULL,
	"url" text NOT NULL,
	"all_events" boolean DEFAULT false NOT NULL,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"params" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "partners_postbacks_method" CHECK (method in ('GET', 'POST'))
);

--> statement-breakpoint
CREATE TABLE "partners_tag_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"row_id" uuid NOT NULL,
	CONSTRAINT "partners_tag_rows_kind" CHECK (kind in ('links', 'integrations', 'campaigns'))
);

--> statement-breakpoint
CREATE TABLE "partners_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE INDEX "partners_api_confirmations_tenant_id_index" ON "partners_api_confirmations" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_api_confirmations_lookup" ON "partners_api_confirmations" USING btree ("partner_id","person_id","tool","hash");
--> statement-breakpoint
CREATE INDEX "partners_api_confirmations_expires" ON "partners_api_confirmations" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX "partners_api_keys_tenant_id_index" ON "partners_api_keys" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_api_keys_hash" ON "partners_api_keys" USING btree ("hash");
--> statement-breakpoint
CREATE INDEX "partners_api_keys_partner" ON "partners_api_keys" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_deliveries_tenant_id_index" ON "partners_deliveries" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_deliveries_fact_postback" ON "partners_deliveries" USING btree ("fact_id","postback_id") WHERE postback_id is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_deliveries_fact_pixel" ON "partners_deliveries" USING btree ("fact_id","integration_id") WHERE postback_id is null;
--> statement-breakpoint
CREATE INDEX "partners_deliveries_due" ON "partners_deliveries" USING btree ("next_attempt_at") WHERE delivered_at is null and dead_at is null;
--> statement-breakpoint
CREATE INDEX "partners_deliveries_partner" ON "partners_deliveries" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_deliveries_fact" ON "partners_deliveries" USING btree ("fact_id");
--> statement-breakpoint
CREATE INDEX "partners_deliveries_integration" ON "partners_deliveries" USING btree ("integration_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_delivery_attempts_tenant_id_index" ON "partners_delivery_attempts" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_delivery_attempts_n" ON "partners_delivery_attempts" USING btree ("delivery_id","n");
--> statement-breakpoint
CREATE INDEX "partners_delivery_attempts_at" ON "partners_delivery_attempts" USING btree ("at");
--> statement-breakpoint
CREATE INDEX "partners_delivery_pauses_tenant_id_index" ON "partners_delivery_pauses" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_delivery_pauses_partner" ON "partners_delivery_pauses" USING btree ("partner_id");
--> statement-breakpoint
CREATE INDEX "partners_integration_goals_tenant_id_index" ON "partners_integration_goals" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_integration_goals_pair" ON "partners_integration_goals" USING btree ("integration_id","goal_id");
--> statement-breakpoint
CREATE INDEX "partners_integration_goals_goal" ON "partners_integration_goals" USING btree ("goal_id");
--> statement-breakpoint
CREATE INDEX "partners_integration_links_tenant_id_index" ON "partners_integration_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_integration_links_pair" ON "partners_integration_links" USING btree ("integration_id","link_id");
--> statement-breakpoint
CREATE INDEX "partners_integration_links_link" ON "partners_integration_links" USING btree ("link_id");
--> statement-breakpoint
CREATE INDEX "partners_integrations_tenant_id_index" ON "partners_integrations" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_integrations_partner" ON "partners_integrations" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_postbacks_tenant_id_index" ON "partners_postbacks" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_postbacks_integration" ON "partners_postbacks" USING btree ("integration_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_tag_rows_tenant_id_index" ON "partners_tag_rows" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_tag_rows_pair" ON "partners_tag_rows" USING btree ("tag_id","kind","row_id");
--> statement-breakpoint
CREATE INDEX "partners_tag_rows_row" ON "partners_tag_rows" USING btree ("kind","row_id");
--> statement-breakpoint
CREATE INDEX "partners_tags_tenant_id_index" ON "partners_tags" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_tags_partner_name" ON "partners_tags" USING btree ("partner_id","name_key");
