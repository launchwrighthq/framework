CREATE TABLE "counters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"profile_id" uuid,
	"tier" smallint DEFAULT 1 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "counters_owner" UNIQUE NULLS NOT DISTINCT("owner_id","profile_id")
);
