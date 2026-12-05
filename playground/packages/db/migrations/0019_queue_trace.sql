ALTER TABLE "queue_jobs" ADD COLUMN "trace" jsonb;
--> statement-breakpoint
ALTER TABLE "queue_outbox" ADD COLUMN "trace" jsonb;
