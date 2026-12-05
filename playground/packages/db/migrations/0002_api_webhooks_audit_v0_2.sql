CREATE TABLE "api_oauth_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"user_id" text NOT NULL,
	"scopes" jsonb,
	"resource" text,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "api_oauth_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"scopes" jsonb,
	"state" text,
	"resource" text,
	"expires_at" timestamp with time zone NOT NULL,
	"decision" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "api_oauth_clients" ADD COLUMN "metadata_url" text;
--> statement-breakpoint
ALTER TABLE "api_oauth_clients" ADD COLUMN "fetched_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "reason" text;
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "ip" text;
--> statement-breakpoint
ALTER TABLE "webhooks_endpoints" ADD COLUMN "owner_kind" text;
--> statement-breakpoint
ALTER TABLE "webhooks_endpoints" ADD COLUMN "owner_id" text;
--> statement-breakpoint
ALTER TABLE "webhooks_endpoints" ADD COLUMN "disabled_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "webhooks_endpoints" ADD COLUMN "disabled_reason" text;
--> statement-breakpoint
CREATE INDEX "api_oauth_grants_tenant_id_index" ON "api_oauth_grants" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "api_oauth_grants_tenant_id_user_id_index" ON "api_oauth_grants" USING btree ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX "webhooks_deliveries_status_delivered_at_index" ON "webhooks_deliveries" USING btree ("status","delivered_at");
--> statement-breakpoint
CREATE INDEX "webhooks_endpoints_tenant_id_owner_kind_owner_id_index" ON "webhooks_endpoints" USING btree ("tenant_id","owner_kind","owner_id");
