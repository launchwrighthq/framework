ALTER TABLE "queue_jobs" ADD COLUMN "notify" text;
--> statement-breakpoint
CREATE INDEX "queue_jobs_ended" ON "queue_jobs" USING btree ("updated_at") WHERE "state" in ('succeeded', 'dead', 'cancelled');
--> statement-breakpoint
CREATE INDEX "queue_effects_settled" ON "queue_effects" USING btree ("settled_at") WHERE "state" in ('confirmed', 'failed');
--> statement-breakpoint
CREATE INDEX "queue_outbox_dead" ON "queue_outbox" USING btree ("dead_at") WHERE "dead_at" is not null;
