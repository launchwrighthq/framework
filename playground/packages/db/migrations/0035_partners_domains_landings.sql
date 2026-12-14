CREATE TABLE "partners_domain_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"domain_id" uuid NOT NULL,
	"link_id" uuid NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_domains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid,
	"hostname" text NOT NULL,
	"kind" text NOT NULL,
	"state" text NOT NULL,
	"verification" text DEFAULT 'pending' NOT NULL,
	"tls" text DEFAULT 'none' NOT NULL,
	"name_servers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"refs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_error" text,
	"added_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp with time zone,
	"live_at" timestamp with time zone,
	CONSTRAINT "partners_domains_kind" CHECK (kind in ('zone', 'cname')),
	CONSTRAINT "partners_domains_state" CHECK (state in ('pending_zone', 'pending_cname', 'pending_cert', 'live', 'failed'))
);

--> statement-breakpoint
CREATE TABLE "partners_landing_build_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"build_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"face" text,
	"locales" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"feedback" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"error_detail" text,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reply" text,
	"driver" text,
	"model" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"uses_run" boolean DEFAULT false NOT NULL,
	"started_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "partners_landing_build_runs_kind" CHECK (kind in ('moments', 'cut', 'words', 'translate')),
	CONSTRAINT "partners_landing_build_runs_status" CHECK (status in ('queued', 'running', 'done', 'failed'))
);

--> statement-breakpoint
CREATE TABLE "partners_landing_builds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"landing_id" uuid NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"subject" jsonb NOT NULL,
	"template" text NOT NULL,
	"step" text DEFAULT 'target' NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"proposals" jsonb,
	"selection" jsonb,
	"words" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"visibility" text,
	"published" jsonb,
	"published_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partners_landing_builds_state" CHECK (state in ('draft', 'published')),
	CONSTRAINT "partners_landing_builds_step" CHECK (step in ('target', 'moments', 'cuts', 'words', 'variants', 'publish'))
);

--> statement-breakpoint
CREATE TABLE "partners_landing_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"landing_id" uuid NOT NULL,
	"variant" text NOT NULL,
	"link_id" uuid NOT NULL,
	"visitor" text NOT NULL,
	"kind" text NOT NULL,
	"click_id" text,
	"language" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "partners_landing_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"build_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"moment" text NOT NULL,
	"role" text NOT NULL,
	"locale" text DEFAULT '' NOT NULL,
	"key" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partners_landing_files_role" CHECK (role in ('still', 'loop'))
);

--> statement-breakpoint
CREATE TABLE "partners_landing_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"landing_id" uuid NOT NULL,
	"variant" text NOT NULL,
	"link_id" uuid NOT NULL,
	"visitor_id" text NOT NULL,
	"user_id" uuid,
	"offer" jsonb NOT NULL,
	"held_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"claimed_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "partners_landing_placement_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"landing_id" uuid NOT NULL,
	"variant" text NOT NULL,
	"weight" integer NOT NULL,
	CONSTRAINT "partners_landing_placement_variants_weight" CHECK (weight between 1 and 100)
);

--> statement-breakpoint
CREATE TABLE "partners_landing_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"subject" jsonb NOT NULL,
	"door" text DEFAULT 'web' NOT NULL,
	"secondary_door" text,
	"opens_in" text DEFAULT 'same' NOT NULL,
	"offer_delay_s" integer DEFAULT 8 NOT NULL,
	"offer_hours" integer,
	"language" text,
	"status" text DEFAULT 'live' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partners_landing_placements_delay" CHECK (offer_delay_s between 0 and 600),
	CONSTRAINT "partners_landing_placements_door" CHECK (door in ('web', 'pwa', 'telegram')),
	CONSTRAINT "partners_landing_placements_opens" CHECK (opens_in in ('same', 'new')),
	CONSTRAINT "partners_landing_placements_second" CHECK (secondary_door is null or (secondary_door in ('web', 'pwa', 'telegram') and secondary_door <> door)),
	CONSTRAINT "partners_landing_placements_status" CHECK (status in ('live', 'paused'))
);

--> statement-breakpoint
CREATE TABLE "partners_landings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"partner_id" uuid,
	"subject" jsonb NOT NULL,
	"subject_key" text NOT NULL,
	"template" text NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"live_generation" integer,
	"page" jsonb,
	"live_page" jsonb,
	"state" text DEFAULT 'draft' NOT NULL,
	"public" boolean DEFAULT false NOT NULL,
	"asked_for" text,
	"request_id" uuid,
	"reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "partners_landings_ask" CHECK (asked_for is null or asked_for in ('public', 'generation')),
	CONSTRAINT "partners_landings_live" CHECK ((live_generation is null) = (live_page is null)),
	CONSTRAINT "partners_landings_state" CHECK (state in ('draft', 'live', 'rejected', 'retired'))
);

--> statement-breakpoint
CREATE INDEX "partners_domain_links_tenant_id_index" ON "partners_domain_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_domain_links_link" ON "partners_domain_links" USING btree ("link_id");
--> statement-breakpoint
CREATE INDEX "partners_domain_links_domain" ON "partners_domain_links" USING btree ("domain_id");
--> statement-breakpoint
CREATE INDEX "partners_domains_tenant_id_index" ON "partners_domains" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_domains_hostname" ON "partners_domains" USING btree ("hostname");
--> statement-breakpoint
CREATE INDEX "partners_domains_partner" ON "partners_domains" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_domains_state" ON "partners_domains" USING btree ("state","created_at");
--> statement-breakpoint
CREATE INDEX "partners_landing_build_runs_tenant_id_index" ON "partners_landing_build_runs" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_build_runs_key" ON "partners_landing_build_runs" USING btree ("build_id","key");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_build_runs_live" ON "partners_landing_build_runs" USING btree ("build_id") WHERE status in ('queued', 'running');
--> statement-breakpoint
CREATE INDEX "partners_landing_build_runs_partner" ON "partners_landing_build_runs" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_landing_builds_tenant_id_index" ON "partners_landing_builds" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_landing_builds_partner_created" ON "partners_landing_builds" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_builds_generation" ON "partners_landing_builds" USING btree ("landing_id","generation");
--> statement-breakpoint
CREATE INDEX "partners_landing_events_tenant_id_index" ON "partners_landing_events" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_events_step" ON "partners_landing_events" USING btree ("placement_id","visitor","kind");
--> statement-breakpoint
CREATE INDEX "partners_landing_events_placement" ON "partners_landing_events" USING btree ("placement_id","at");
--> statement-breakpoint
CREATE INDEX "partners_landing_events_link" ON "partners_landing_events" USING btree ("link_id","at");
--> statement-breakpoint
CREATE INDEX "partners_landing_files_tenant_id_index" ON "partners_landing_files" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_files_place" ON "partners_landing_files" USING btree ("build_id","moment","role","locale");
--> statement-breakpoint
CREATE INDEX "partners_landing_holds_tenant_id_index" ON "partners_landing_holds" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_holds_visitor" ON "partners_landing_holds" USING btree ("placement_id","visitor_id");
--> statement-breakpoint
CREATE INDEX "partners_landing_holds_user" ON "partners_landing_holds" USING btree ("user_id") WHERE user_id is not null;
--> statement-breakpoint
CREATE INDEX "partners_landing_placement_variants_tenant_id_index" ON "partners_landing_placement_variants" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_placement_variants_pair" ON "partners_landing_placement_variants" USING btree ("placement_id","landing_id","variant");
--> statement-breakpoint
CREATE INDEX "partners_landing_placement_variants_landing" ON "partners_landing_placement_variants" USING btree ("landing_id");
--> statement-breakpoint
CREATE INDEX "partners_landing_placements_tenant_id_index" ON "partners_landing_placements" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_placements_slug" ON "partners_landing_placements" USING btree ("tenant_id","slug");
--> statement-breakpoint
CREATE UNIQUE INDEX "partners_landing_placements_link" ON "partners_landing_placements" USING btree ("link_id");
--> statement-breakpoint
CREATE INDEX "partners_landing_placements_partner" ON "partners_landing_placements" USING btree ("partner_id");
--> statement-breakpoint
CREATE INDEX "partners_landings_tenant_id_index" ON "partners_landings" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "partners_landings_partner" ON "partners_landings" USING btree ("partner_id","created_at");
--> statement-breakpoint
CREATE INDEX "partners_landings_subject" ON "partners_landings" USING btree ("tenant_id","subject_key");
--> statement-breakpoint
CREATE INDEX "partners_landings_public" ON "partners_landings" USING btree ("tenant_id","public","state");
