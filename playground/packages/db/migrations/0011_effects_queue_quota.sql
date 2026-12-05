CREATE TABLE "queue_effects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"state" text DEFAULT 'reserved' NOT NULL,
	"policy" text DEFAULT 'reconcile' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result" jsonb,
	"last_error" text,
	"calls" integer DEFAULT 0 NOT NULL,
	"checks" integer DEFAULT 0 NOT NULL,
	"next_check_at" timestamp with time zone,
	"holder" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"settled_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "queue_pauses" (
	"pattern" text PRIMARY KEY NOT NULL,
	"actor_id" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "ratelimit_quota_windows" (
	"policy" text NOT NULL,
	"subject" text NOT NULL,
	"day" date NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"held" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ratelimit_quota_windows_policy_subject_day_pk" PRIMARY KEY("policy","subject","day")
);

--> statement-breakpoint
CREATE TABLE "ratelimit_reservations" (
	"id" uuid NOT NULL,
	"policy" text NOT NULL,
	"subject" text NOT NULL,
	"day" date NOT NULL,
	"cost" integer NOT NULL,
	"owner" text NOT NULL,
	"state" text DEFAULT 'held' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "ratelimit_reservations_id_policy_subject_day_pk" PRIMARY KEY("id","policy","subject","day")
);

--> statement-breakpoint
DROP INDEX "queue_jobs_dedupe";
--> statement-breakpoint
ALTER TABLE "queue_jobs" ADD COLUMN "lease_losses" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "queue_jobs" ADD COLUMN "cancel_requested_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "queue_jobs" ADD COLUMN "paused_from" text;
--> statement-breakpoint
ALTER TABLE "queue_jobs" ADD COLUMN "result" jsonb;
--> statement-breakpoint
ALTER TABLE "queue_jobs" ADD COLUMN "generation" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "queue_effects_key" ON "queue_effects" USING btree ("name","key");
--> statement-breakpoint
CREATE INDEX "queue_effects_job" ON "queue_effects" USING btree ("job_id");
--> statement-breakpoint
CREATE INDEX "queue_effects_reconcile" ON "queue_effects" USING btree ("next_check_at") WHERE "state" = 'uncertain';
--> statement-breakpoint
CREATE INDEX "ratelimit_quota_windows_ends_at_index" ON "ratelimit_quota_windows" USING btree ("ends_at");
--> statement-breakpoint
CREATE INDEX "ratelimit_reservations_state_expires_at_index" ON "ratelimit_reservations" USING btree ("state","expires_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "queue_jobs_dedupe" ON "queue_jobs" USING btree ("kind","dedupe_key") WHERE "dedupe_key" is not null and "state" in ('queued', 'running', 'failed', 'waiting', 'paused');
