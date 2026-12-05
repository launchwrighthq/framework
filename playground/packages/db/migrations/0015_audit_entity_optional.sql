ALTER TABLE "audit_events" ALTER COLUMN "entity" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_events" ALTER COLUMN "entity_id" DROP NOT NULL;
