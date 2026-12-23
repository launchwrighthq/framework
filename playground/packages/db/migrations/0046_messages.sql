ALTER TABLE "notify_deliveries" ADD COLUMN "receipt_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "notify_deliveries" ADD COLUMN "conversion_subject" text;
--> statement-breakpoint
ALTER TABLE "notify_subscriptions" ADD COLUMN "install_hash" text;
--> statement-breakpoint
ALTER TABLE "notify_subscriptions" ADD COLUMN "saved_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "telegram_users" ADD COLUMN "start_payload" text;
--> statement-breakpoint
ALTER TABLE "telegram_users" ADD COLUMN "is_premium" boolean;
--> statement-breakpoint
ALTER TABLE "telegram_users" ADD COLUMN "last_seen_at" timestamp with time zone;
