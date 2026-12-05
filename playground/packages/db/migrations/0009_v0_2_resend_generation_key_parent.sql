ALTER TABLE "api_keys" ADD COLUMN "parent_key_id" text;
--> statement-breakpoint
ALTER TABLE "mail_outbox" ADD COLUMN "generation" integer DEFAULT 0 NOT NULL;
