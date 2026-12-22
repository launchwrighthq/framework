CREATE TABLE "partners_disputes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payment_id" text NOT NULL,
	"dispute_ref" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "partners_disputes_state" CHECK (state in ('open', 'won', 'lost'))
);

--> statement-breakpoint
CREATE TABLE "partners_unearned" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"payment_id" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"base_kind" text NOT NULL,
	"price_minor" bigint NOT NULL,
	"refunded_minor" bigint DEFAULT 0 NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"settled_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "partners_unearned_amounts" CHECK (amount_minor >= 0 and price_minor >= amount_minor and refunded_minor between 0 and price_minor),
	CONSTRAINT "partners_unearned_base_kind" CHECK (base_kind in ('net', 'price')),
	CONSTRAINT "partners_unearned_reason" CHECK (reason in ('no_rate')),
	CONSTRAINT "partners_unearned_state" CHECK (state in ('waiting', 'earned', 'closed'))
);

--> statement-breakpoint
CREATE TABLE "referrals_source_reversals" (
	"tenant_id" uuid NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	"reversed_at" timestamp with time zone,
	"refunded_minor" bigint DEFAULT 0 NOT NULL,
	"of_minor" bigint,
	"holds" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referrals_source_reversals_pk" PRIMARY KEY("tenant_id","source_kind","source_id"),
	CONSTRAINT "referrals_source_reversals_refunded" CHECK (refunded_minor >= 0 and (of_minor is null or refunded_minor <= of_minor))
);

--> statement-breakpoint
ALTER TABLE "partners_ledger" DROP CONSTRAINT "partners_ledger_kind";
--> statement-breakpoint
ALTER TABLE "referrals_reward_totals" DROP CONSTRAINT "referrals_reward_totals_left_nonnegative";
--> statement-breakpoint
ALTER TABLE "referrals_reward_totals" DROP CONSTRAINT "referrals_reward_totals_parts_nonnegative";
--> statement-breakpoint
DROP INDEX "partners_ledger_payment_kind";
--> statement-breakpoint
DROP INDEX "referrals_links_user_owner_unique";
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD COLUMN "refund_ref" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD COLUMN "base_minor" bigint;
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD COLUMN "base_currency" char(3);
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD COLUMN "base_kind" text;
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD COLUMN "rate" numeric;
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD COLUMN "rate_day" date;
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD COLUMN "rate_source" text;
--> statement-breakpoint
ALTER TABLE "payments_payments" ADD COLUMN "fee" bigint;
--> statement-breakpoint
ALTER TABLE "payments_payments" ADD COLUMN "refund_log" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "payments_payments" ADD COLUMN "dispute" jsonb;
--> statement-breakpoint
ALTER TABLE "referrals_claims" ADD COLUMN "recover_from" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "referrals_links" ADD COLUMN "folded_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "referrals_links" ADD COLUMN "folded_from" uuid;
--> statement-breakpoint
ALTER TABLE "referrals_reward_totals" ADD COLUMN "held" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "referrals_rewards" ADD COLUMN "reduced_amount" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "referrals_rewards" ADD COLUMN "held_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "referrals_rewards" ADD COLUMN "refold_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "referrals_rewards" ADD COLUMN "counted_reduced" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "referrals_rewards" ADD COLUMN "counted_held" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE INDEX "partners_disputes_tenant_id_index" ON "partners_disputes" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_disputes_payment_ref" ON "partners_disputes" USING btree ("tenant_id","payment_id","dispute_ref");
--> statement-breakpoint
CREATE INDEX "partners_disputes_open" ON "partners_disputes" USING btree ("payment_id") WHERE state = 'open';
--> statement-breakpoint
CREATE INDEX "partners_unearned_tenant_id_index" ON "partners_unearned" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_unearned_payment" ON "partners_unearned" USING btree ("tenant_id","payment_id");
--> statement-breakpoint
CREATE INDEX "partners_unearned_partner" ON "partners_unearned" USING btree ("partner_id","state","settled_at");
--> statement-breakpoint
CREATE INDEX "partners_unearned_waiting" ON "partners_unearned" USING btree ("settled_at") WHERE state = 'waiting';
--> statement-breakpoint
CREATE INDEX "partners_unearned_user" ON "partners_unearned" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "referrals_source_reversals_tenant_id_index" ON "referrals_source_reversals" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_events_paid_subject" ON "partners_events" USING btree ("tenant_id","subject") WHERE kind = 'user.paid';
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_ledger_goal_reversal" ON "partners_ledger" USING btree ("partner_id","goal_number","user_id") WHERE kind = 'cpa_reversal';
--> statement-breakpoint
CREATE INDEX "payments_payments_settled_change" ON "payments_payments" USING btree ("updated_at","id") WHERE settled_at is not null;
--> statement-breakpoint
CREATE INDEX "referrals_links_owner" ON "referrals_links" USING btree ("owner_id");
--> statement-breakpoint
CREATE INDEX "referrals_rewards_refold" ON "referrals_rewards" USING btree ("refold_at") WHERE refold_at is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_ledger_payment_kind" ON "partners_ledger" USING btree ("payment_id","kind","refund_ref") WHERE payment_id is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_links_user_owner_unique" ON "referrals_links" USING btree ("owner_id") WHERE kind = 'user' and folded_at is null;
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD CONSTRAINT "partners_ledger_base_kind" CHECK (base_kind in ('net', 'price'));
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD CONSTRAINT "partners_ledger_refund_ref" CHECK (refund_ref = '' or kind = 'refund');
--> statement-breakpoint
ALTER TABLE "partners_ledger" ADD CONSTRAINT "partners_ledger_kind" CHECK (kind in ('share', 'refund', 'cpa', 'cpa_reversal', 'settlement', 'settlement_return'));
--> statement-breakpoint
ALTER TABLE "referrals_reward_totals" ADD CONSTRAINT "referrals_reward_totals_left_nonnegative" CHECK (earned - claimed - cancelled - held >= 0);
--> statement-breakpoint
ALTER TABLE "referrals_reward_totals" ADD CONSTRAINT "referrals_reward_totals_parts_nonnegative" CHECK (earned >= 0 and claimed >= 0 and cancelled >= 0 and held >= 0);
--> statement-breakpoint
ALTER TABLE "referrals_rewards" ADD CONSTRAINT "referrals_rewards_counted" CHECK (counted_reduced between 0 and amount and counted_held between 0 and amount);
--> statement-breakpoint
ALTER TABLE "referrals_rewards" ADD CONSTRAINT "referrals_rewards_reduced" CHECK (reduced_amount between 0 and amount);
