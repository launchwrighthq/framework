DROP TABLE "analytics_dirty_hours" CASCADE;
--> statement-breakpoint
DROP TABLE "analytics_rollup_state" CASCADE;
--> statement-breakpoint
DROP TABLE "analytics_rollups" CASCADE;
--> statement-breakpoint
DROP TABLE "analytics_snapshots" CASCADE;
--> statement-breakpoint
DROP TABLE "analytics_stat_buckets" CASCADE;
--> statement-breakpoint
CREATE TABLE "stats_buckets" (
	"tenant_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"d1" text DEFAULT '' NOT NULL,
	"d2" text DEFAULT '' NOT NULL,
	"d3" text DEFAULT '' NOT NULL,
	"d4" text DEFAULT '' NOT NULL,
	"value" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stats_buckets_tenant_id_metric_hour_d1_d2_d3_d4_pk" PRIMARY KEY("tenant_id","metric","hour","d1","d2","d3","d4")
);

--> statement-breakpoint
CREATE TABLE "stats_days" (
	"tenant_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"day" timestamp with time zone NOT NULL,
	"d1" text DEFAULT '' NOT NULL,
	"d2" text DEFAULT '' NOT NULL,
	"d3" text DEFAULT '' NOT NULL,
	"d4" text DEFAULT '' NOT NULL,
	"value" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stats_days_tenant_id_metric_day_d1_d2_d3_d4_pk" PRIMARY KEY("tenant_id","metric","day","d1","d2","d3","d4")
);

--> statement-breakpoint
CREATE TABLE "stats_marks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "stats_person_days" (
	"tenant_id" uuid NOT NULL,
	"fact" text NOT NULL,
	"day" timestamp with time zone NOT NULL,
	"subject" text NOT NULL,
	"d1" text DEFAULT '' NOT NULL,
	"d2" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "stats_person_days_tenant_id_fact_day_subject_d1_d2_pk" PRIMARY KEY("tenant_id","fact","day","subject","d1","d2")
);

--> statement-breakpoint
CREATE TABLE "stats_snapshots" (
	"key" text NOT NULL,
	"range" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"value" jsonb NOT NULL,
	CONSTRAINT "stats_snapshots_key_range_pk" PRIMARY KEY("key","range")
);

--> statement-breakpoint
CREATE TABLE "stats_state" (
	"source" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"version" text NOT NULL,
	"fingerprint" text,
	"covered_from" timestamp with time zone NOT NULL,
	"covered_to" timestamp with time zone NOT NULL,
	"complete" boolean DEFAULT false NOT NULL,
	"touched_from" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone NOT NULL,
	"last_rows" integer DEFAULT 0 NOT NULL,
	"last_ms" integer DEFAULT 0 NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL
);

--> statement-breakpoint
CREATE INDEX "stats_buckets_tenant_id_index" ON "stats_buckets" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "stats_buckets_hour_idx" ON "stats_buckets" USING btree ("hour");
--> statement-breakpoint
CREATE INDEX "stats_days_tenant_id_index" ON "stats_days" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "stats_days_day_idx" ON "stats_days" USING btree ("day");
--> statement-breakpoint
CREATE INDEX "stats_marks_source_idx" ON "stats_marks" USING btree ("source","id");
--> statement-breakpoint
CREATE INDEX "stats_person_days_tenant_id_index" ON "stats_person_days" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "stats_person_days_subject_idx" ON "stats_person_days" USING btree ("subject");
