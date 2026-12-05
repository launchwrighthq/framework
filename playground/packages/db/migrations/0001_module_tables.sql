CREATE TABLE "cache_entries" (
	"tenant" text DEFAULT '' NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "cache_entries_tenant_key_pk" PRIMARY KEY("tenant","key")
);

--> statement-breakpoint
CREATE TABLE "proxy_bindings" (
	"identity" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"lease_id" text NOT NULL,
	"sticky" boolean NOT NULL,
	"proxy_id" text NOT NULL,
	"proxy" jsonb NOT NULL,
	"password" text,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"bound_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint
CREATE TABLE "ratelimit_buckets" (
	"key" text PRIMARY KEY NOT NULL,
	"count" double precision NOT NULL,
	"prev" double precision DEFAULT 0 NOT NULL,
	"start" bigint NOT NULL,
	"allowed" boolean NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint
CREATE TABLE "telegram_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bot_id" bigint NOT NULL,
	"tg_user_id" bigint NOT NULL,
	"chat_id" bigint NOT NULL,
	"user_id" text,
	"locale" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
DROP INDEX "notify_preferences_user_id_type_channel_index";
--> statement-breakpoint
ALTER TABLE "notify_preferences" ADD COLUMN "tenant_id" uuid NOT NULL;
--> statement-breakpoint
CREATE INDEX "cache_entries_expires_at_index" ON "cache_entries" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX "proxy_bindings_provider_proxy_id_index" ON "proxy_bindings" USING btree ("provider","proxy_id");
--> statement-breakpoint
CREATE INDEX "ratelimit_buckets_expires_at_index" ON "ratelimit_buckets" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX "telegram_users_tenant_id_index" ON "telegram_users" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_users_bot_id_tg_user_id_index" ON "telegram_users" USING btree ("bot_id","tg_user_id");
--> statement-breakpoint
CREATE INDEX "telegram_users_tenant_id_bot_id_index" ON "telegram_users" USING btree ("tenant_id","bot_id");
--> statement-breakpoint
CREATE INDEX "telegram_users_tenant_id_user_id_index" ON "telegram_users" USING btree ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX "notify_preferences_tenant_id_index" ON "notify_preferences" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "notify_preferences_tenant_id_user_id_type_channel_index" ON "notify_preferences" USING btree ("tenant_id","user_id","type","channel");
--> statement-breakpoint
CREATE INDEX "queue_jobs_claim" ON "queue_jobs" USING btree ("priority" DESC NULLS FIRST,"run_at") WHERE "state" in ('queued', 'failed');
--> statement-breakpoint
CREATE INDEX "queue_jobs_lease" ON "queue_jobs" USING btree ("lease_until") WHERE "state" = 'running';
--> statement-breakpoint
CREATE UNIQUE INDEX "queue_jobs_dedupe" ON "queue_jobs" USING btree ("kind","dedupe_key") WHERE "dedupe_key" is not null and "state" in ('queued', 'running', 'failed');
