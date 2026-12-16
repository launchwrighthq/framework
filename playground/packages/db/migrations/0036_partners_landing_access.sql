CREATE TABLE "partners_landing_access" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"doors" jsonb DEFAULT '["web","pwa","telegram"]'::jsonb NOT NULL,
	"templates" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE INDEX "partners_landing_access_tenant_id_index" ON "partners_landing_access" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_access_partner" ON "partners_landing_access" USING btree ("partner_id");
