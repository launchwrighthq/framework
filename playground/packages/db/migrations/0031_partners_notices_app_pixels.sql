CREATE TABLE "partners_app_pixels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"fact_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "approvals_requests" ADD COLUMN "notices_sent" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX "partners_app_pixels_tenant_id_index" ON "partners_app_pixels" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_app_pixels_fact" ON "partners_app_pixels" USING btree ("integration_id","fact_id");
--> statement-breakpoint
CREATE INDEX "partners_app_pixels_user" ON "partners_app_pixels" USING btree ("user_id","sent_at");
