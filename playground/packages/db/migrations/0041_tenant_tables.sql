DROP INDEX "app_credit_grants_claim_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX "app_credit_grants_claim_unique" ON "credit_grants" USING btree ("tenant_id","claim_id");
