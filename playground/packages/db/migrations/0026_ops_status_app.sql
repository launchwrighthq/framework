CREATE TABLE "ops_status_chat" (
	"chat_id" text PRIMARY KEY NOT NULL,
	"title" text,
	"state" text DEFAULT 'off' NOT NULL,
	"level" text DEFAULT 'warning' NOT NULL,
	"sources" jsonb DEFAULT '"all"'::jsonb NOT NULL,
	"quiet_from" smallint,
	"quiet_to" smallint,
	"home" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "ops_status_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"key" text NOT NULL,
	"severity" text NOT NULL,
	"state" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"link" text,
	"mail_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"routing" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"messages" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"resolved_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "ops_status_mute" (
	"pattern" text PRIMARY KEY NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"set_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "ops_status_target" (
	"name" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"state" text DEFAULT 'unknown' NOT NULL,
	"fail_count" integer DEFAULT 0 NOT NULL,
	"pass_count" integer DEFAULT 0 NOT NULL,
	"edge_fail_count" integer DEFAULT 0 NOT NULL,
	"changed_at" timestamp with time zone,
	"last_batch_at" timestamp with time zone,
	"last_check_at" timestamp with time zone
);

--> statement-breakpoint
CREATE UNIQUE INDEX "ops_status_event_mail_message_id_index" ON "ops_status_event" USING btree ("mail_message_id");
--> statement-breakpoint
CREATE INDEX "ops_status_event_key_created_at_index" ON "ops_status_event" USING btree ("key","created_at");
--> statement-breakpoint
CREATE INDEX "ops_status_event_created_at_index" ON "ops_status_event" USING btree ("created_at");
