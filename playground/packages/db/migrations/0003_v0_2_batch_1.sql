CREATE TABLE "ops_alert_log" (
	"key" text PRIMARY KEY NOT NULL,
	"severity" text,
	"delivered_at" timestamp with time zone,
	"held" integer DEFAULT 0 NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payments_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver" text NOT NULL,
	"event_id" text NOT NULL,
	"state" text DEFAULT 'received' NOT NULL,
	"event" jsonb NOT NULL,
	"outcome" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "payments_reversals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver" text NOT NULL,
	"ref" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "telegram_chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bot_id" bigint NOT NULL,
	"chat_id" bigint NOT NULL,
	"type" text NOT NULL,
	"title" text,
	"status" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	"bound_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "telegram_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bot_id" bigint NOT NULL,
	"user_id" text NOT NULL,
	"token_sha256" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "telegram_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"tg_user_id" bigint NOT NULL,
	"role" text NOT NULL,
	"granted_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "payments_payments" ADD COLUMN "method" text;
--> statement-breakpoint
ALTER TABLE "payments_payments" ADD COLUMN "seller" text;
--> statement-breakpoint
ALTER TABLE "telegram_users" ADD COLUMN "username" text;
--> statement-breakpoint
ALTER TABLE "telegram_users" ADD COLUMN "write_access_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "telegram_users" ADD COLUMN "write_access_source" text;
--> statement-breakpoint
ALTER TABLE "telegram_users" ADD COLUMN "blocked_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_events_driver_event_id_index" ON "payments_events" USING btree ("driver","event_id");
--> statement-breakpoint
CREATE INDEX "payments_events_state_next_at_index" ON "payments_events" USING btree ("state","next_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_reversals_driver_ref_index" ON "payments_reversals" USING btree ("driver","ref");
--> statement-breakpoint
CREATE INDEX "telegram_chats_tenant_id_index" ON "telegram_chats" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_chats_bot_id_chat_id_index" ON "telegram_chats" USING btree ("bot_id","chat_id");
--> statement-breakpoint
CREATE INDEX "telegram_chats_tenant_id_subject_type_subject_id_index" ON "telegram_chats" USING btree ("tenant_id","subject_type","subject_id");
--> statement-breakpoint
CREATE INDEX "telegram_links_tenant_id_index" ON "telegram_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_links_token_sha256_index" ON "telegram_links" USING btree ("token_sha256");
--> statement-breakpoint
CREATE INDEX "telegram_links_bot_id_user_id_index" ON "telegram_links" USING btree ("bot_id","user_id");
--> statement-breakpoint
CREATE INDEX "telegram_roles_tenant_id_index" ON "telegram_roles" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_roles_tenant_id_tg_user_id_role_index" ON "telegram_roles" USING btree ("tenant_id","tg_user_id","role");
--> statement-breakpoint
CREATE INDEX "telegram_roles_tenant_id_role_index" ON "telegram_roles" USING btree ("tenant_id","role");
