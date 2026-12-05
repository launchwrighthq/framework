CREATE TABLE "telegram_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"expires_at" timestamp with time zone,
	"uses" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

