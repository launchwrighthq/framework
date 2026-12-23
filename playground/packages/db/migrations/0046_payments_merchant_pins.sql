CREATE TABLE "payment_relay_bindings" (
	"id" text PRIMARY KEY NOT NULL,
	"connection" text NOT NULL,
	"consumer" text NOT NULL,
	"revision" text NOT NULL,
	"product" jsonb NOT NULL,
	"plan" jsonb NOT NULL,
	"binding" jsonb NOT NULL,
	"active" boolean NOT NULL,
	"version" integer NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payment_relay_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt" text NOT NULL,
	"digest" text NOT NULL,
	"tenant_id" text NOT NULL,
	"consumer" text NOT NULL,
	"buyer" text NOT NULL,
	"store" text NOT NULL,
	"origin" text NOT NULL,
	"connection" text NOT NULL,
	"version" integer NOT NULL,
	"binding_id" text NOT NULL,
	"product" jsonb NOT NULL,
	"plan" jsonb NOT NULL,
	"plan_ref" text NOT NULL,
	"return_url" text NOT NULL,
	"external_id" text,
	"payment_id" text,
	"order_id" text,
	"provider_ref" text,
	"hosted" text,
	"state" text DEFAULT 'prepared' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	"poll_at" timestamp with time zone,
	"paid_through" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "payment_relay_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"connection" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"claim" text,
	"due" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checkout_id" text NOT NULL,
	"consumer" text NOT NULL,
	"body" jsonb NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payment_relay_identities" (
	"id" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"version" integer DEFAULT 0 NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payment_relay_operations" (
	"id" text PRIMARY KEY NOT NULL,
	"connection" text NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"digest" text NOT NULL,
	"state" text NOT NULL,
	"claim" text NOT NULL,
	"lease" timestamp with time zone NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payment_relay_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"connection" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"claim" text,
	"due" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"digest" text NOT NULL,
	"raw" text,
	"headers" jsonb NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payment_relay_references" (
	"id" text PRIMARY KEY NOT NULL,
	"checkout_id" text NOT NULL,
	"native" text NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"total" text,
	"gross" text,
	"refunded" text DEFAULT '0' NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payments_merchant_pins" (
	"driver" text NOT NULL,
	"provider" text NOT NULL,
	"account" text NOT NULL,
	"environment" text NOT NULL,
	"usage" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_merchant_pins_driver_pk" PRIMARY KEY("driver")
);

--> statement-breakpoint
CREATE TABLE "payments_write_claims" (
	"payment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"operation_id" text NOT NULL,
	"amount" bigint,
	"reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_write_claims_payment_id_kind_pk" PRIMARY KEY("payment_id","kind")
);

--> statement-breakpoint
ALTER TABLE "payments_orders" ADD COLUMN "subscription_updated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "payments_write_claims" ADD CONSTRAINT "payments_write_claims_payment_id_payments_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "payments_payments"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "payment_relay_bindings_connection_consumer_active_index" ON "payment_relay_bindings" USING btree ("connection","consumer","active");
--> statement-breakpoint
CREATE INDEX "payment_relay_checkouts_tenant_id_index" ON "payment_relay_checkouts" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_relay_checkouts_attempt_index" ON "payment_relay_checkouts" USING btree ("attempt");
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_relay_checkouts_connection_provider_ref_index" ON "payment_relay_checkouts" USING btree ("connection","provider_ref");
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_relay_checkouts_order_id_index" ON "payment_relay_checkouts" USING btree ("order_id");
--> statement-breakpoint
CREATE INDEX "payment_relay_checkouts_poll_at_index" ON "payment_relay_checkouts" USING btree ("poll_at");
--> statement-breakpoint
CREATE INDEX "payment_relay_deliveries_due_index" ON "payment_relay_deliveries" USING btree ("due");
--> statement-breakpoint
CREATE INDEX "payment_relay_deliveries_checkout_id_index" ON "payment_relay_deliveries" USING btree ("checkout_id");
--> statement-breakpoint
CREATE INDEX "payment_relay_operations_connection_state_index" ON "payment_relay_operations" USING btree ("connection","state");
--> statement-breakpoint
CREATE INDEX "payment_relay_receipts_due_index" ON "payment_relay_receipts" USING btree ("due");
--> statement-breakpoint
CREATE INDEX "payment_relay_references_checkout_id_kind_index" ON "payment_relay_references" USING btree ("checkout_id","kind");
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_merchant_pins_provider_environment_account_index" ON "payments_merchant_pins" USING btree ("provider","environment","account");
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_write_claims_operation_id_index" ON "payments_write_claims" USING btree ("operation_id");
