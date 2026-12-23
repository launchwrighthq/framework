CREATE TABLE "payments_merchant_quarantine" (
	"payment_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_merchant_quarantine_payment_id_pk" PRIMARY KEY("payment_id")
);

--> statement-breakpoint
CREATE TABLE "payments_refund_requests" (
	"operation_id" text NOT NULL,
	"payment_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_refund_requests_operation_id_pk" PRIMARY KEY("operation_id")
);

--> statement-breakpoint
ALTER TABLE "payments_merchant_quarantine" ADD CONSTRAINT "payments_merchant_quarantine_payment_id_payments_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "payments_payments"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payments_refund_requests" ADD CONSTRAINT "payments_refund_requests_payment_id_payments_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "payments_payments"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "payments_refund_requests_payment_id_index" ON "payments_refund_requests" USING btree ("payment_id");
--> statement-breakpoint
ALTER TABLE "payments_merchant_pins" ADD CONSTRAINT "payments_merchant_environment" CHECK (environment in ('sandbox', 'production'));
