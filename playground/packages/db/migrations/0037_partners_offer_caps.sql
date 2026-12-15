ALTER TABLE "partners_partners" ADD COLUMN "offers_enabled" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "partners_partners" ADD COLUMN "offers_max" integer;
--> statement-breakpoint
ALTER TABLE "partners_partners" ADD COLUMN "offers_per_day" integer;
--> statement-breakpoint
ALTER TABLE "partners_partners" ADD CONSTRAINT "partners_partners_offer_caps" CHECK (coalesce(offers_max, 1) >= 1 and coalesce(offers_per_day, 1) >= 1);
