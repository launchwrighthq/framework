CREATE TABLE "partners_campaign_ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"network" text NOT NULL,
	"external_adset_id" text NOT NULL,
	"external_ad_id" text NOT NULL,
	"link_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_campaign_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"link_id" uuid NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_campaign_spend_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"day" text NOT NULL,
	"usd_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_minor" text NOT NULL,
	"rate" text NOT NULL,
	"rate_quoted" text NOT NULL,
	"rate_day" text NOT NULL,
	"impressions" integer,
	"clicks" integer
);

--> statement-breakpoint
CREATE TABLE "partners_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_on" text NOT NULL,
	"ends_on" text,
	"spend_source" text DEFAULT 'manual' NOT NULL,
	"spend_split" text DEFAULT 'even' NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"amount_minor" text DEFAULT '0' NOT NULL,
	"network" text,
	"external_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "partners_campaigns_days" CHECK (ends_on is null or ends_on >= starts_on),
	CONSTRAINT "partners_campaigns_source" CHECK (spend_source in ('manual', 'imported')),
	CONSTRAINT "partners_campaigns_split" CHECK (spend_split in ('even', 'daily'))
);

--> statement-breakpoint
CREATE TABLE "payments_fx_rates" (
	"currency" text NOT NULL,
	"day" date NOT NULL,
	"value" numeric NOT NULL,
	"quoted" text NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "payments_fx_rates_currency_day_pk" PRIMARY KEY("currency","day")
);

--> statement-breakpoint
CREATE INDEX "partners_campaign_ads_tenant_id_index" ON "partners_campaign_ads" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_campaign_ads_network_ad" ON "partners_campaign_ads" USING btree ("network","external_ad_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_campaign_ads_link" ON "partners_campaign_ads" USING btree ("link_id") WHERE link_id is not null;
--> statement-breakpoint
CREATE INDEX "partners_campaign_ads_campaign" ON "partners_campaign_ads" USING btree ("campaign_id");
--> statement-breakpoint
CREATE INDEX "partners_campaign_links_tenant_id_index" ON "partners_campaign_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_campaign_links_pair" ON "partners_campaign_links" USING btree ("campaign_id","link_id");
--> statement-breakpoint
CREATE INDEX "partners_campaign_links_link" ON "partners_campaign_links" USING btree ("link_id");
--> statement-breakpoint
CREATE INDEX "partners_campaign_spend_days_tenant_id_index" ON "partners_campaign_spend_days" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_campaign_spend_days_day" ON "partners_campaign_spend_days" USING btree ("campaign_id","day");
--> statement-breakpoint
CREATE INDEX "partners_campaigns_tenant_id_index" ON "partners_campaigns" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_campaigns_partner" ON "partners_campaigns" USING btree ("partner_id","starts_on");
