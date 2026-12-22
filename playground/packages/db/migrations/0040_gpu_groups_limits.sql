CREATE TABLE "gpu_fleet_state" (
	"environment" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"jobs_table" text,
	"state" json NOT NULL
);

--> statement-breakpoint
CREATE TABLE "gpu_limit_events" (
	"environment" text NOT NULL,
	"day" text NOT NULL,
	"level" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "gpu_limit_events_environment_day_level_name_kind_pk" PRIMARY KEY("environment","day","level","name","kind")
);

--> statement-breakpoint
ALTER TABLE "gpu_cost_ledger" ADD COLUMN "environment" text;
--> statement-breakpoint
ALTER TABLE "gpu_cost_ledger" ADD COLUMN "group" text;
--> statement-breakpoint
ALTER TABLE "gpu_cost_ledger" ADD COLUMN "card" text;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "environment" text;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "group" text;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "card" text;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "gpus" integer;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "purpose" text;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "stop_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "agent" text;
--> statement-breakpoint
CREATE INDEX "gpu_hosts_environment_released_at_index" ON "gpu_hosts" USING btree ("environment","released_at");
