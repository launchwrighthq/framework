ALTER TABLE "queue_jobs" ADD COLUMN "state_data" jsonb;
--> statement-breakpoint
ALTER TABLE "queue_jobs" ADD COLUMN "affinity" text;
