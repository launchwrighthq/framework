CREATE TABLE "gpu_machine_strikes" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"machine" text NOT NULL,
	"owner" text,
	"reason" text NOT NULL,
	"note" text,
	"at" timestamp with time zone NOT NULL,
	"cleared_at" timestamp with time zone
);

--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "provider_machine" text;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "provider_owner" text;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "ready_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX "gpu_machine_strikes_provider_machine_index" ON "gpu_machine_strikes" USING btree ("provider","machine");
