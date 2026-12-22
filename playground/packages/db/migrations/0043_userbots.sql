CREATE TABLE "userbots_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"tg_user_id" text NOT NULL,
	"username" text,
	"phone_enc" text NOT NULL,
	"phone_hint" text NOT NULL,
	"country" text,
	"state" text DEFAULT 'active' NOT NULL,
	"session_enc" text,
	"app" text NOT NULL,
	"leased_until" timestamp with time zone,
	"leased_by" text,
	"usage_day" text,
	"lookups_today" integer DEFAULT 0 NOT NULL,
	"calls_today" integer DEFAULT 0 NOT NULL,
	"last_call_at" timestamp with time zone,
	"rest_until" timestamp with time zone,
	"lookups_per_day" integer,
	"calls_per_day" integer,
	"gap_seconds" integer,
	"last_ok_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "userbots_logins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"phone_enc" text NOT NULL,
	"code_hash_enc" text NOT NULL,
	"session_enc" text NOT NULL,
	"app" text NOT NULL,
	"account_id" uuid,
	"created_by" text,
	"expires_at" timestamp with time zone NOT NULL,
	"busy_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "userbots_peers" (
	"account_id" uuid NOT NULL,
	"peer_id" text NOT NULL,
	"username" text,
	"kind" text NOT NULL,
	"access_hash" text NOT NULL,
	"resolved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "userbots_peers_account_id_peer_id_pk" PRIMARY KEY("account_id","peer_id")
);

--> statement-breakpoint
ALTER TABLE "userbots_logins" ADD CONSTRAINT "userbots_logins_account_id_userbots_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "userbots_accounts"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "userbots_peers" ADD CONSTRAINT "userbots_peers_account_id_userbots_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "userbots_accounts"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "userbots_accounts_label_index" ON "userbots_accounts" USING btree ("label");
--> statement-breakpoint
CREATE UNIQUE INDEX "userbots_accounts_tg_user_id_index" ON "userbots_accounts" USING btree ("tg_user_id");
--> statement-breakpoint
CREATE INDEX "userbots_accounts_state_index" ON "userbots_accounts" USING btree ("state");
--> statement-breakpoint
CREATE INDEX "userbots_logins_expires_at_index" ON "userbots_logins" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX "userbots_logins_account_id_index" ON "userbots_logins" USING btree ("account_id");
--> statement-breakpoint
CREATE INDEX "userbots_peers_peer_id_index" ON "userbots_peers" USING btree ("peer_id");
--> statement-breakpoint
CREATE INDEX "userbots_peers_username_index" ON "userbots_peers" USING btree ("username");
