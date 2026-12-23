ALTER TABLE "auth_magic_links" ADD COLUMN "challenge_id" text;
--> statement-breakpoint
ALTER TABLE "auth_visitors" ADD COLUMN "pending_continuation" jsonb;
--> statement-breakpoint
ALTER TABLE "rbac_roles" ADD CONSTRAINT "rbac_roles_tenant_id_slug_unique" UNIQUE NULLS NOT DISTINCT("tenant_id","slug");
--> statement-breakpoint
ALTER TABLE "rbac_user_roles" ADD CONSTRAINT "rbac_user_roles_user_id_role_id_tenant_id_unique" UNIQUE NULLS NOT DISTINCT("user_id","role_id","tenant_id");
