ALTER TABLE "webhooks_deliveries" ALTER COLUMN "body" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "webhooks_deliveries" ADD COLUMN "ref" jsonb;
