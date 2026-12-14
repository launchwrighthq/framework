CREATE TABLE "partners_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"link_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"condition" jsonb NOT NULL,
	"locked_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "partners_goals_number_positive" CHECK (number >= 1)
);

--> statement-breakpoint
CREATE TABLE "partners_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"payment_id" text,
	"goal_number" integer,
	"user_id" uuid,
	"payout_id" uuid,
	"earned_at" timestamp with time zone NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"terms_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partners_ledger_kind" CHECK (kind in ('share', 'refund', 'cpa', 'settlement', 'settlement_return'))
);

--> statement-breakpoint
CREATE TABLE "partners_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"code" integer NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'direct' NOT NULL,
	"token" text NOT NULL,
	"target" jsonb,
	"opens_telegram" boolean DEFAULT false NOT NULL,
	"offer" jsonb,
	"goal_prompt" jsonb,
	"params" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "partners_links_code_positive" CHECK (code >= 1),
	CONSTRAINT "partners_links_kind" CHECK (kind in ('direct', 'landing', 'bot'))
);

--> statement-breakpoint
CREATE TABLE "partners_payouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"request_id" uuid,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"rail" text NOT NULL,
	"address" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"tx_hash" text,
	"note" text,
	"reason" text,
	CONSTRAINT "partners_payouts_amount" CHECK (amount_minor > 0),
	CONSTRAINT "partners_payouts_state" CHECK (state in ('pending', 'paid', 'rejected'))
);

--> statement-breakpoint
CREATE TABLE "partners_terms_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"payout_model" text NOT NULL,
	"share_bp" integer NOT NULL,
	"cpa_rule" text NOT NULL,
	"payout_days" integer NOT NULL,
	"cpa_hold_days" integer NOT NULL,
	"min_request_minor" bigint,
	"currency" char(3) NOT NULL,
	"goal_prices" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"payout_rail" text,
	"payout_address" text,
	"effective_from" timestamp with time zone NOT NULL,
	"actor_id" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "approvals_requests" ADD COLUMN "org_id" text;
--> statement-breakpoint
ALTER TABLE "approvals_requests" ADD COLUMN "subject" text;
--> statement-breakpoint
CREATE INDEX "partners_events_tenant_id_index" ON "partners_events" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_events_user_key" ON "partners_events" USING btree ("partner_id","user_id","kind","subject") WHERE user_id is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_events_visitor_key" ON "partners_events" USING btree ("partner_id","kind","subject") WHERE user_id is null;
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_events_click_key" ON "partners_events" USING btree ("partner_id","kind","subject") WHERE subject like 'k:%';
--> statement-breakpoint
CREATE INDEX "partners_events_partner" ON "partners_events" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_events_partner_kind" ON "partners_events" USING btree ("partner_id","kind","created_at");
--> statement-breakpoint
CREATE INDEX "partners_events_user" ON "partners_events" USING btree ("user_id","partner_id");
--> statement-breakpoint
CREATE INDEX "partners_events_link" ON "partners_events" USING btree ("link_id","created_at") WHERE link_id is not null;
--> statement-breakpoint
CREATE INDEX "partners_goals_tenant_id_index" ON "partners_goals" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_goals_number" ON "partners_goals" USING btree ("partner_id","number");
--> statement-breakpoint
CREATE INDEX "partners_ledger_tenant_id_index" ON "partners_ledger" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_ledger_payment_kind" ON "partners_ledger" USING btree ("payment_id","kind") WHERE payment_id is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_ledger_goal_user" ON "partners_ledger" USING btree ("partner_id","goal_number","user_id") WHERE kind = 'cpa';
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_ledger_payout_kind" ON "partners_ledger" USING btree ("payout_id","kind") WHERE payout_id is not null;
--> statement-breakpoint
CREATE INDEX "partners_ledger_partner_available" ON "partners_ledger" USING btree ("partner_id","available_at");
--> statement-breakpoint
CREATE INDEX "partners_ledger_partner_earned" ON "partners_ledger" USING btree ("partner_id","earned_at");
--> statement-breakpoint
CREATE INDEX "partners_links_tenant_id_index" ON "partners_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_links_code" ON "partners_links" USING btree ("partner_id","code");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_links_token" ON "partners_links" USING btree ("tenant_id","token");
--> statement-breakpoint
CREATE INDEX "partners_links_partner" ON "partners_links" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_payouts_tenant_id_index" ON "partners_payouts" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_payouts_open" ON "partners_payouts" USING btree ("partner_id") WHERE state = 'pending';
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_payouts_tx" ON "partners_payouts" USING btree ("rail","tx_hash") WHERE tx_hash is not null;
--> statement-breakpoint
CREATE INDEX "partners_payouts_partner" ON "partners_payouts" USING btree ("partner_id","requested_at");
--> statement-breakpoint
CREATE INDEX "partners_terms_history_tenant_id_index" ON "partners_terms_history" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_terms_history_partner" ON "partners_terms_history" USING btree ("partner_id","effective_from");
--> statement-breakpoint
CREATE INDEX "approvals_requests_org" ON "approvals_requests" USING btree ("tenant_id","org_id","created_at") WHERE org_id is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_requests_open_subject" ON "approvals_requests" USING btree ("tenant_id","kind","subject") WHERE state = 'pending' and subject is not null;
