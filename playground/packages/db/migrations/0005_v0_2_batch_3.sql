CREATE TABLE "modals_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"user_id" uuid,
	"visitor_id" uuid,
	"modal" text NOT NULL,
	"abtest" text,
	"variant" text,
	"subject_ref" text,
	"face" text,
	"outcome" text,
	"surface" text NOT NULL,
	"shown_seen" boolean DEFAULT false NOT NULL,
	"shown_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "modals_events_show_id_unique" UNIQUE("show_id")
);

--> statement-breakpoint
DROP INDEX "queue_jobs_dedupe";
--> statement-breakpoint
ALTER TABLE "modals_events" ADD CONSTRAINT "modals_events_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "modals_events" ADD CONSTRAINT "modals_events_visitor_id_auth_visitors_id_fk" FOREIGN KEY ("visitor_id") REFERENCES "auth_visitors"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "modals_events_tenant_id_index" ON "modals_events" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "modals_events_tenant_id_modal_shown_at_index" ON "modals_events" USING btree ("tenant_id","modal","shown_at");
--> statement-breakpoint
CREATE INDEX "modals_events_tenant_id_abtest_shown_at_index" ON "modals_events" USING btree ("tenant_id","abtest","shown_at");
--> statement-breakpoint
CREATE INDEX "modals_events_user_id_shown_at_index" ON "modals_events" USING btree ("user_id","shown_at");
--> statement-breakpoint
CREATE INDEX "modals_events_visitor_id_index" ON "modals_events" USING btree ("visitor_id");
--> statement-breakpoint
CREATE INDEX "modals_events_shown_at_index" ON "modals_events" USING btree ("shown_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "queue_jobs_dedupe" ON "queue_jobs" USING btree ("kind","dedupe_key") WHERE "dedupe_key" is not null and "state" in ('queued', 'running', 'failed', 'waiting');
