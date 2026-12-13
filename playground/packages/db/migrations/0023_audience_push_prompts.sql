CREATE TABLE "audience_acquisitions" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"channel" text NOT NULL,
	"rule" text NOT NULL,
	"surface" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"click_id_name" text,
	"referrer_host" text,
	"landing" text,
	"in_app" text,
	"start_param" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "audience_seo_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"engine" text NOT NULL,
	"day" date NOT NULL,
	"url" text NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"impressions" bigint DEFAULT 0 NOT NULL,
	"position_sum" double precision DEFAULT 0 NOT NULL
);

--> statement-breakpoint
CREATE TABLE "audience_seo_queries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"engine" text NOT NULL,
	"day" date NOT NULL,
	"query" text NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"impressions" bigint DEFAULT 0 NOT NULL,
	"position_sum" double precision DEFAULT 0 NOT NULL
);

--> statement-breakpoint
CREATE TABLE "notify_push_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"user_id" text,
	"visitor_id" uuid,
	"outcome" text NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "audience_acquisitions" ADD CONSTRAINT "audience_acquisitions_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "audience_acquisitions_tenant_id_index" ON "audience_acquisitions" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "audience_acquisitions_tenant_id_created_at_index" ON "audience_acquisitions" USING btree ("tenant_id","created_at");
--> statement-breakpoint
CREATE INDEX "audience_acquisitions_tenant_id_source_channel_index" ON "audience_acquisitions" USING btree ("tenant_id","source","channel");
--> statement-breakpoint
CREATE INDEX "audience_seo_pages_tenant_id_index" ON "audience_seo_pages" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "audience_seo_pages_tenant_id_engine_day_url_index" ON "audience_seo_pages" USING btree ("tenant_id","engine","day","url");
--> statement-breakpoint
CREATE INDEX "audience_seo_pages_tenant_id_day_index" ON "audience_seo_pages" USING btree ("tenant_id","day");
--> statement-breakpoint
CREATE INDEX "audience_seo_queries_tenant_id_index" ON "audience_seo_queries" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "audience_seo_queries_tenant_id_engine_day_query_index" ON "audience_seo_queries" USING btree ("tenant_id","engine","day","query");
--> statement-breakpoint
CREATE INDEX "audience_seo_queries_tenant_id_day_index" ON "audience_seo_queries" USING btree ("tenant_id","day");
--> statement-breakpoint
CREATE INDEX "notify_push_prompts_tenant_id_index" ON "notify_push_prompts" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "notify_push_prompts_tenant_id_device_id_index" ON "notify_push_prompts" USING btree ("tenant_id","device_id");
--> statement-breakpoint
CREATE INDEX "notify_push_prompts_user_id_index" ON "notify_push_prompts" USING btree ("user_id");
