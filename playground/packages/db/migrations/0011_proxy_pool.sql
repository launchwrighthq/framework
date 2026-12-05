DROP TABLE "proxy_bindings" CASCADE;
--> statement-breakpoint
CREATE TABLE "proxy_assignments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"exit_id" text NOT NULL,
	"task" text NOT NULL,
	"holder" text NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"release_reason" text
);

--> statement-breakpoint
CREATE TABLE "proxy_bans" (
	"exit_id" text NOT NULL,
	"task" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"reason" text NOT NULL,
	"banned_at" timestamp with time zone NOT NULL,
	CONSTRAINT "proxy_bans_exit_id_task_subject_pk" PRIMARY KEY("exit_id","task","subject")
);

--> statement-breakpoint
CREATE TABLE "proxy_exits" (
	"id" text PRIMARY KEY NOT NULL,
	"profile" text NOT NULL,
	"driver" text NOT NULL,
	"plan" text,
	"external_id" text NOT NULL,
	"scheme" text NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"exit_ip" text,
	"country" text,
	"username" text,
	"secret" text,
	"valid" boolean DEFAULT true NOT NULL,
	"expires_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "proxy_assignments" ADD CONSTRAINT "proxy_assignments_exit_id_proxy_exits_id_fk" FOREIGN KEY ("exit_id") REFERENCES "proxy_exits"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "proxy_bans" ADD CONSTRAINT "proxy_bans_exit_id_proxy_exits_id_fk" FOREIGN KEY ("exit_id") REFERENCES "proxy_exits"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "proxy_assignments_task_holder_index" ON "proxy_assignments" USING btree ("task","holder") WHERE released_at is null;
--> statement-breakpoint
CREATE INDEX "proxy_assignments_task_exit_id_index" ON "proxy_assignments" USING btree ("task","exit_id") WHERE released_at is null;
--> statement-breakpoint
CREATE INDEX "proxy_assignments_task_holder_released_at_index" ON "proxy_assignments" USING btree ("task","holder","released_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE UNIQUE INDEX "proxy_exits_profile_external_id_index" ON "proxy_exits" USING btree ("profile","external_id");
--> statement-breakpoint
CREATE INDEX "proxy_exits_profile_country_index" ON "proxy_exits" USING btree ("profile","country") WHERE valid;
