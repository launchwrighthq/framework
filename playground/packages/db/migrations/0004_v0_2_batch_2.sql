CREATE TABLE "auth_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid,
	"visitor_id" uuid,
	"device_key" text NOT NULL,
	"surface" text DEFAULT 'browser' NOT NULL,
	"browser" text,
	"os" text,
	"form" text DEFAULT 'unknown' NOT NULL,
	"tg_platform" text,
	"app_version" text,
	"user_agent" text,
	"locale" text,
	"timezone" text,
	"tz_source" text DEFAULT 'default' NOT NULL,
	"first_place" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_place" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"name" text,
	"session_count" integer DEFAULT 0 NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"forgotten_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "auth_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"user_id" text,
	"session_id" text,
	"device_id" text,
	"place" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL
);

--> statement-breakpoint
CREATE TABLE "auth_link_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"kind" text NOT NULL,
	"user_id" text,
	"visitor_id" text,
	"intent" text,
	"continuation" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "auth_link_tokens_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "auth_merges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"from_user_id" text NOT NULL,
	"into_user_id" text NOT NULL,
	"origin" text NOT NULL,
	"actor" text NOT NULL,
	"plan" jsonb NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"steps_done" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "auth_visitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"cookie_hash" text NOT NULL,
	"user_id" uuid,
	"pending_user_id" text,
	"first_touch" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"referral" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"attached_at" timestamp with time zone,
	CONSTRAINT "auth_visitors_cookie_hash_unique" UNIQUE("cookie_hash")
);

--> statement-breakpoint
CREATE TABLE "queue_outbox_deliveries" (
	"event_id" uuid NOT NULL,
	"listener" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "queue_outbox_deliveries_event_id_listener_pk" PRIMARY KEY("event_id","listener")
);

--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "last_place" jsonb;
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "device_id" uuid;
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "surface" text DEFAULT 'browser' NOT NULL;
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "transport" text DEFAULT 'cookie' NOT NULL;
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "remember" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "ended_reason" text;
--> statement-breakpoint
ALTER TABLE "auth_trusted_browsers" ADD COLUMN "device_id" uuid;
--> statement-breakpoint
ALTER TABLE "auth_users" ADD COLUMN "timezone" text;
--> statement-breakpoint
ALTER TABLE "auth_users" ADD COLUMN "last_seen_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "auth_users" ADD COLUMN "merged_into_id" text;
--> statement-breakpoint
ALTER TABLE "queue_outbox" ADD COLUMN "ordering_key" text;
--> statement-breakpoint
ALTER TABLE "auth_devices" ADD CONSTRAINT "auth_devices_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "auth_devices" ADD CONSTRAINT "auth_devices_visitor_id_auth_visitors_id_fk" FOREIGN KEY ("visitor_id") REFERENCES "auth_visitors"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "auth_visitors" ADD CONSTRAINT "auth_visitors_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "queue_outbox_deliveries" ADD CONSTRAINT "queue_outbox_deliveries_event_id_queue_outbox_id_fk" FOREIGN KEY ("event_id") REFERENCES "queue_outbox"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "auth_devices_tenant_id_index" ON "auth_devices" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_devices_tenant_id_user_id_device_key_index" ON "auth_devices" USING btree ("tenant_id","user_id","device_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_devices_tenant_id_visitor_id_device_key_index" ON "auth_devices" USING btree ("tenant_id","visitor_id","device_key");
--> statement-breakpoint
CREATE INDEX "auth_devices_user_id_index" ON "auth_devices" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "auth_events_tenant_id_index" ON "auth_events" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "auth_events_tenant_id_user_id_at_index" ON "auth_events" USING btree ("tenant_id","user_id","at");
--> statement-breakpoint
CREATE INDEX "auth_events_at_index" ON "auth_events" USING btree ("at");
--> statement-breakpoint
CREATE INDEX "auth_link_tokens_tenant_id_index" ON "auth_link_tokens" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "auth_link_tokens_tenant_id_kind_index" ON "auth_link_tokens" USING btree ("tenant_id","kind");
--> statement-breakpoint
CREATE INDEX "auth_link_tokens_expires_at_index" ON "auth_link_tokens" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX "auth_merges_tenant_id_index" ON "auth_merges" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "auth_merges_tenant_id_from_user_id_index" ON "auth_merges" USING btree ("tenant_id","from_user_id");
--> statement-breakpoint
CREATE INDEX "auth_merges_tenant_id_into_user_id_index" ON "auth_merges" USING btree ("tenant_id","into_user_id");
--> statement-breakpoint
CREATE INDEX "auth_visitors_tenant_id_index" ON "auth_visitors" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "auth_visitors_tenant_id_user_id_index" ON "auth_visitors" USING btree ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX "auth_visitors_last_seen_at_index" ON "auth_visitors" USING btree ("last_seen_at");
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_device_id_auth_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "auth_devices"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "auth_trusted_browsers" ADD CONSTRAINT "auth_trusted_browsers_device_id_auth_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "auth_devices"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "auth_sessions_device_id_index" ON "auth_sessions" USING btree ("device_id");
--> statement-breakpoint
CREATE INDEX "queue_outbox_ordering" ON "queue_outbox" USING btree ("ordering_key","occurred_at") WHERE "ordering_key" is not null and "delivered_at" is null and "dead_at" is null;
