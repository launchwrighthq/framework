-- A/B tests moved to abtests. As modules/analytics/ts/upgrades/0.2.0.mts does, the old table goes only when it is empty.
DO $$
BEGIN
	IF to_regclass('analytics_exposures') IS NOT NULL THEN
		IF NOT EXISTS (SELECT 1 FROM analytics_exposures) THEN
			DROP TABLE "analytics_exposures";
		ELSE
			RAISE EXCEPTION 'analytics.exposures.not_empty: table analytics_exposures holds rows, so it stays. Copy the rows to abtests_events, delete them, then migrate again.';
		END IF;
	END IF;
END $$;
--> statement-breakpoint
CREATE TABLE "abtests_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"exposure_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"action" text,
	"user_id" uuid,
	"visitor_id" uuid,
	"test" text NOT NULL,
	"group_name" text NOT NULL,
	"subject_ref" text,
	"surface" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "analytics_dirty_hours" (
	"source" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"marked_at" timestamp with time zone NOT NULL,
	"counted_mark" timestamp with time zone,
	CONSTRAINT "analytics_dirty_hours_source_hour_pk" PRIMARY KEY("source","hour")
);

--> statement-breakpoint
CREATE TABLE "analytics_rollup_state" (
	"source" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"covered_from" timestamp with time zone NOT NULL,
	"covered_to" timestamp with time zone NOT NULL,
	"complete" boolean DEFAULT false NOT NULL,
	"last_run_at" timestamp with time zone NOT NULL,
	"last_rows" integer DEFAULT 0 NOT NULL,
	"last_ms" integer DEFAULT 0 NOT NULL
);

--> statement-breakpoint
CREATE TABLE "analytics_snapshots" (
	"key" text NOT NULL,
	"range" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"value" jsonb NOT NULL,
	CONSTRAINT "analytics_snapshots_key_range_pk" PRIMARY KEY("key","range")
);

--> statement-breakpoint
CREATE TABLE "analytics_stat_buckets" (
	"tenant_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"d1" text DEFAULT '' NOT NULL,
	"d2" text DEFAULT '' NOT NULL,
	"d3" text DEFAULT '' NOT NULL,
	"d4" text DEFAULT '' NOT NULL,
	"value" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_stat_buckets_tenant_id_metric_hour_d1_d2_d3_d4_pk" PRIMARY KEY("tenant_id","metric","hour","d1","d2","d3","d4")
);

--> statement-breakpoint
CREATE INDEX "abtests_events_tenant_id_index" ON "abtests_events" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "abtests_events_exposure_unique" ON "abtests_events" USING btree ("exposure_id") WHERE kind = 'exposed';
--> statement-breakpoint
CREATE UNIQUE INDEX "abtests_events_action_unique" ON "abtests_events" USING btree ("exposure_id","action") WHERE kind = 'action';
--> statement-breakpoint
CREATE INDEX "abtests_events_tenant_id_test_at_index" ON "abtests_events" USING btree ("tenant_id","test","at");
--> statement-breakpoint
CREATE INDEX "abtests_events_user_id_at_index" ON "abtests_events" USING btree ("user_id","at");
--> statement-breakpoint
CREATE INDEX "abtests_events_visitor_id_index" ON "abtests_events" USING btree ("visitor_id") WHERE visitor_id is not null;
--> statement-breakpoint
CREATE INDEX "analytics_stat_buckets_tenant_id_index" ON "analytics_stat_buckets" USING btree ("tenant_id");
