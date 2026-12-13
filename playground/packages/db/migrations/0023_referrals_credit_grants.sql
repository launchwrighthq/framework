CREATE TABLE "credit_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"credits" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "referrals_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"inviter_id" uuid NOT NULL,
	"invitee_id" uuid NOT NULL,
	"link_token" text NOT NULL,
	"partner_link_id" uuid,
	"state" text DEFAULT 'pending' NOT NULL,
	"signals" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"click_id" text,
	"params" jsonb,
	"params_missing" jsonb,
	"landing_id" text,
	"variant" text,
	"language" text,
	"offer" jsonb,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	"reason" text
);

--> statement-breakpoint
CREATE TABLE "referrals_invite_counters" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"opened" integer DEFAULT 0 NOT NULL,
	"shared" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referrals_invite_counters_pk" PRIMARY KEY("user_id"),
	CONSTRAINT "referrals_invite_counters_nonnegative" CHECK (opened >= 0 and shared >= 0)
);

--> statement-breakpoint
CREATE TABLE "referrals_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"partner_link_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "referrals_rate_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"rates" jsonb NOT NULL,
	"from_at" timestamp with time zone NOT NULL,
	"actor_id" text,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referrals_rate_history_levels" CHECK (jsonb_array_length(rates) >= 1)
);

--> statement-breakpoint
CREATE TABLE "referrals_reward_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"key" text NOT NULL,
	"amounts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "referrals_reward_totals" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"earned" bigint DEFAULT 0 NOT NULL,
	"claimed" bigint DEFAULT 0 NOT NULL,
	"cancelled" bigint DEFAULT 0 NOT NULL,
	"earned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referrals_reward_totals_pk" PRIMARY KEY("user_id","kind"),
	CONSTRAINT "referrals_reward_totals_left_nonnegative" CHECK (earned - claimed - cancelled >= 0),
	CONSTRAINT "referrals_reward_totals_parts_nonnegative" CHECK (earned >= 0 and claimed >= 0 and cancelled >= 0)
);

--> statement-breakpoint
CREATE TABLE "referrals_rewards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"earner_id" uuid NOT NULL,
	"source_user_id" uuid NOT NULL,
	"depth" integer NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"value_minor" bigint DEFAULT 0 NOT NULL,
	"currency" char(3),
	"base_amount" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"folded_at" timestamp with time zone,
	CONSTRAINT "referrals_rewards_amount_positive" CHECK (amount > 0),
	CONSTRAINT "referrals_rewards_depth_positive" CHECK (depth >= 1)
);

--> statement-breakpoint
CREATE INDEX "credit_grants_tenant_id_index" ON "credit_grants" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "app_credit_grants_claim_unique" ON "credit_grants" USING btree ("claim_id");
--> statement-breakpoint
CREATE INDEX "referrals_claims_tenant_id_index" ON "referrals_claims" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_claims_invitee_unique" ON "referrals_claims" USING btree ("invitee_id");
--> statement-breakpoint
CREATE INDEX "referrals_claims_inviter" ON "referrals_claims" USING btree ("inviter_id","claimed_at");
--> statement-breakpoint
CREATE INDEX "referrals_claims_state" ON "referrals_claims" USING btree ("state","claimed_at");
--> statement-breakpoint
CREATE INDEX "referrals_claims_claimed" ON "referrals_claims" USING btree ("claimed_at");
--> statement-breakpoint
CREATE INDEX "referrals_claims_inviter_click" ON "referrals_claims" USING btree ("inviter_id","click_id") WHERE click_id is not null;
--> statement-breakpoint
CREATE INDEX "referrals_claims_partner_link" ON "referrals_claims" USING btree ("partner_link_id","claimed_at") WHERE partner_link_id is not null;
--> statement-breakpoint
CREATE INDEX "referrals_claims_params_missing" ON "referrals_claims" USING btree ("inviter_id","claimed_at") WHERE params_missing is not null;
--> statement-breakpoint
CREATE INDEX "referrals_invite_counters_tenant_id_index" ON "referrals_invite_counters" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "referrals_links_tenant_id_index" ON "referrals_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_links_token_unique" ON "referrals_links" USING btree ("tenant_id","token");
--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_links_user_owner_unique" ON "referrals_links" USING btree ("owner_id") WHERE kind = 'user';
--> statement-breakpoint
CREATE INDEX "referrals_links_partner_link" ON "referrals_links" USING btree ("partner_link_id") WHERE partner_link_id is not null;
--> statement-breakpoint
CREATE INDEX "referrals_rate_history_tenant_id_index" ON "referrals_rate_history" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "referrals_rate_history_from" ON "referrals_rate_history" USING btree ("tenant_id","from_at");
--> statement-breakpoint
CREATE INDEX "referrals_reward_claims_tenant_id_index" ON "referrals_reward_claims" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_reward_claims_user_key_unique" ON "referrals_reward_claims" USING btree ("user_id","key");
--> statement-breakpoint
CREATE INDEX "referrals_reward_totals_tenant_id_index" ON "referrals_reward_totals" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "referrals_rewards_tenant_id_index" ON "referrals_rewards" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_rewards_source_unique" ON "referrals_rewards" USING btree ("source_kind","source_id","earner_id","kind");
--> statement-breakpoint
CREATE INDEX "referrals_rewards_earner" ON "referrals_rewards" USING btree ("earner_id","created_at");
--> statement-breakpoint
CREATE INDEX "referrals_rewards_earner_source" ON "referrals_rewards" USING btree ("earner_id","source_user_id");
--> statement-breakpoint
CREATE INDEX "referrals_rewards_source_user" ON "referrals_rewards" USING btree ("source_user_id");
--> statement-breakpoint
CREATE INDEX "referrals_rewards_unfolded" ON "referrals_rewards" USING btree ("created_at") WHERE folded_at is null;
