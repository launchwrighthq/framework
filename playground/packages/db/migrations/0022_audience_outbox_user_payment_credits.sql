CREATE TABLE "payments_credits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver" text NOT NULL,
	"ref" text NOT NULL,
	"payment_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "auth_link_tokens" ADD COLUMN "audience" text;
--> statement-breakpoint
ALTER TABLE "auth_visitors" ADD COLUMN "pending_audience" text;
--> statement-breakpoint
ALTER TABLE "mail_outbox" ADD COLUMN "user_id" text;
--> statement-breakpoint
ALTER TABLE "payments_payments" ADD COLUMN "checked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "payments_credits" ADD CONSTRAINT "payments_credits_payment_id_payments_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "payments_payments"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_credits_driver_ref_payment_id_index" ON "payments_credits" USING btree ("driver","ref","payment_id");
--> statement-breakpoint
CREATE INDEX "payments_credits_payment_id_index" ON "payments_credits" USING btree ("payment_id");
--> statement-breakpoint
CREATE INDEX "payments_payments_driver_state_updated_at_index" ON "payments_payments" USING btree ("driver","state","updated_at");
