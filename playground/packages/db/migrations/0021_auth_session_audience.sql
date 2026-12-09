ALTER TABLE "auth_sessions" ADD COLUMN "audience" text DEFAULT 'default' NOT NULL;
