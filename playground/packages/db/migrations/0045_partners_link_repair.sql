ALTER TABLE "partners_links" DROP COLUMN "opens_telegram";
--> statement-breakpoint
CREATE TABLE "partners_browser_ids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"visitor_id" uuid NOT NULL,
	"user_id" uuid,
	"ids" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "auth_email_codes" ADD COLUMN "visitor_id" text;
--> statement-breakpoint
ALTER TABLE "auth_magic_links" ADD COLUMN "visitor_id" text;
--> statement-breakpoint
ALTER TABLE "partners_deliveries" ADD COLUMN "delivered_to" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "partners_partners" ADD COLUMN "last_link_code" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE partners_partners p SET last_link_code = l.code
FROM (SELECT partner_id, max(code) AS code FROM partners_links GROUP BY partner_id) l
WHERE l.partner_id = p.id AND l.code > p.last_link_code;
--> statement-breakpoint
ALTER TABLE "referrals_claims" ADD COLUMN "released_at" timestamp with time zone;
--> statement-breakpoint
UPDATE referrals_claims SET released_at = now()
WHERE state = 'pending' AND released_at IS NULL AND jsonb_array_length(signals) > 0;
--> statement-breakpoint
CREATE INDEX "partners_browser_ids_tenant_id_index" ON "partners_browser_ids" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_browser_ids_visitor" ON "partners_browser_ids" USING btree ("tenant_id","visitor_id");
--> statement-breakpoint
CREATE INDEX "partners_browser_ids_user" ON "partners_browser_ids" USING btree ("user_id","updated_at") WHERE user_id is not null;
--> statement-breakpoint
CREATE INDEX "partners_browser_ids_guest" ON "partners_browser_ids" USING btree ("updated_at") WHERE user_id is null;
--> statement-breakpoint
-- The rows of purged links go first: a foreign key refuses them. Each table logs its count.
DO $$
DECLARE
  child text;
  gone bigint;
BEGIN
  FOREACH child IN ARRAY ARRAY['partners_integration_links', 'partners_campaign_links', 'partners_domain_links', 'partners_bot_links', 'partners_landing_placements'] LOOP
    EXECUTE format('DELETE FROM %I c WHERE NOT EXISTS (SELECT 1 FROM partners_links l WHERE l.id = c.link_id)', child);
    GET DIAGNOSTICS gone = ROW_COUNT;
    RAISE NOTICE '%: deleted % rows of purged links', child, gone;
  END LOOP;
  DELETE FROM partners_landing_placement_variants v WHERE NOT EXISTS (SELECT 1 FROM partners_landing_placements p WHERE p.id = v.placement_id);
  GET DIAGNOSTICS gone = ROW_COUNT;
  RAISE NOTICE 'partners_landing_placement_variants: deleted % rows of purged links', gone;
END $$;
--> statement-breakpoint
ALTER TABLE "partners_bot_links" ADD CONSTRAINT "partners_bot_links_link_id_partners_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "partners_links"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners_campaign_links" ADD CONSTRAINT "partners_campaign_links_link_id_partners_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "partners_links"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners_domain_links" ADD CONSTRAINT "partners_domain_links_link_id_partners_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "partners_links"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners_integration_links" ADD CONSTRAINT "partners_integration_links_link_id_partners_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "partners_links"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners_landing_placement_variants" ADD CONSTRAINT "partners_landing_placement_variants_placement" FOREIGN KEY ("placement_id") REFERENCES "partners_landing_placements"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners_landing_placements" ADD CONSTRAINT "partners_landing_placements_link_id_partners_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "partners_links"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "partners_deliveries_leased" ON "partners_deliveries" USING btree ("partner_id","lease_until") WHERE lease_until is not null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS auth_devices_first_ip ON auth_devices (tenant_id, (first_place->>'ip'), user_id) WHERE user_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS auth_devices_last_ip ON auth_devices (tenant_id, (last_place->>'ip'), user_id) WHERE user_id IS NOT NULL;
