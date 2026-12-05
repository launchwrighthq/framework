CREATE TABLE "analytics_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"actor_id" text NOT NULL,
	"props" jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_events_id_at_pk" PRIMARY KEY("id","at")
);

--> statement-breakpoint
CREATE TABLE "analytics_exposures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"experiment" text NOT NULL,
	"variant" text NOT NULL,
	"actor_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_exposures_tenant_id_experiment_actor_id_unique" UNIQUE("tenant_id","experiment","actor_id")
);

--> statement-breakpoint
CREATE TABLE "analytics_rollups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"bucket" text NOT NULL,
	"bucket_start" timestamp with time zone NOT NULL,
	"dims_hash" text NOT NULL,
	"dims" jsonb NOT NULL,
	"count" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_rollups_tenant_id_name_bucket_bucket_start_dims_hash_unique" UNIQUE("tenant_id","name","bucket","bucket_start","dims_hash")
);

--> statement-breakpoint
CREATE TABLE "api_idempotency" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"caller" text NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" integer,
	"body" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"hash" text NOT NULL,
	"scopes" jsonb NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "api_oauth_clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"redirect_uris" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_oauth_clients_client_id_unique" UNIQUE("client_id")
);

--> statement-breakpoint
CREATE TABLE "api_oauth_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"user_id" text NOT NULL,
	"code_hash" text NOT NULL,
	"code_challenge" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"scopes" jsonb,
	"resource" text,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_oauth_codes_code_hash_unique" UNIQUE("code_hash")
);

--> statement-breakpoint
CREATE TABLE "api_oauth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"family" text NOT NULL,
	"client_id" text NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"hash" text NOT NULL,
	"scopes" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_oauth_tokens_hash_unique" UNIQUE("hash")
);

--> statement-breakpoint
CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "approvals_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"requested_by" text NOT NULL,
	"reviewed_by" text,
	"reason" text,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" text NOT NULL,
	"impersonator_id" text,
	"via" text,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"meta" jsonb
);

--> statement-breakpoint
CREATE TABLE "auth_email_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "auth_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"subject" text NOT NULL,
	"email" text,
	"email_verified" boolean DEFAULT false NOT NULL,
	"secret" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "auth_magic_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "auth_magic_links_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "auth_recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"kind" text DEFAULT 'user' NOT NULL,
	"impersonator_id" text,
	"method" text NOT NULL,
	"place" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "auth_sessions_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "auth_totp" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"confirmed_at" timestamp with time zone,
	"last_step" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "auth_trusted_browsers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"place" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "auth_trusted_browsers_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "auth_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"email" text,
	"display_name" text DEFAULT '' NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"nickname" text
);

--> statement-breakpoint
CREATE TABLE "config_audit" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"scope" text NOT NULL,
	"scope_id" text DEFAULT '' NOT NULL,
	"old_value" jsonb,
	"new_value" jsonb,
	"updated_by" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "config_overrides" (
	"key" text NOT NULL,
	"scope" text NOT NULL,
	"scope_id" text DEFAULT '' NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" text NOT NULL,
	"reason" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "config_overrides_key_scope_scope_id_pk" PRIMARY KEY("key","scope","scope_id")
);

--> statement-breakpoint
CREATE TABLE "console_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "gpu_cost_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"host_id" text NOT NULL,
	"provider" text NOT NULL,
	"shape" text NOT NULL,
	"pool" text NOT NULL,
	"service" text,
	"ref" text,
	"seconds" double precision NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL
);

--> statement-breakpoint
CREATE TABLE "gpu_hosts" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"pool" text NOT NULL,
	"shape" text NOT NULL,
	"provider" text NOT NULL,
	"trust" text NOT NULL,
	"price_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"token_digest" text NOT NULL,
	"services" json NOT NULL,
	"state" text NOT NULL,
	"machine_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"registered_at" timestamp with time zone,
	"last_beat_at" timestamp with time zone,
	"last_work_at" timestamp with time zone,
	"busy" integer DEFAULT 0 NOT NULL,
	"drain" boolean DEFAULT false NOT NULL,
	"released_at" timestamp with time zone,
	"release_reason" text
);

--> statement-breakpoint
CREATE TABLE "llm_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"task" text NOT NULL,
	"modality" text DEFAULT 'chat' NOT NULL,
	"profile" text NOT NULL,
	"driver" text NOT NULL,
	"model" text NOT NULL,
	"chain_position" smallint DEFAULT 0 NOT NULL,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"status" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cache_read_tokens" integer,
	"cache_write_tokens" integer,
	"thinking_tokens" integer,
	"images" integer DEFAULT 0 NOT NULL,
	"request_chars" integer DEFAULT 0 NOT NULL,
	"response_chars" integer DEFAULT 0 NOT NULL,
	"audio_ms" integer,
	"latency_ms" integer NOT NULL,
	"cost_usd" numeric(18, 9),
	"prompt_name" text,
	"prompt_hash" text,
	"tenant_id" uuid,
	"actor" text,
	"job_id" text,
	"http_status" smallint,
	"error_kind" text,
	"error" text
);

--> statement-breakpoint
CREATE TABLE "llm_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver" text NOT NULL,
	"model" text NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"input_usd_per_mtok" numeric(14, 6),
	"output_usd_per_mtok" numeric(14, 6),
	"cache_read_usd_per_mtok" numeric(14, 6),
	"cache_write_usd_per_mtok" numeric(14, 6),
	"usd_per_image" numeric(14, 6),
	"usd_per_kchars" numeric(14, 6),
	"usd_per_minute" numeric(14, 6),
	"source" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_prices_driver_model_effective_from_unique" UNIQUE("driver","model","effective_from")
);

--> statement-breakpoint
CREATE TABLE "llm_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"path" text NOT NULL,
	"version" integer NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_prompts_path_version_unique" UNIQUE("path","version")
);

--> statement-breakpoint
CREATE TABLE "lora_loras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"version" integer NOT NULL,
	"base_model" text NOT NULL,
	"trigger_words" jsonb NOT NULL,
	"sha256" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"storage_key" text NOT NULL,
	"trainer" text,
	"meta" jsonb,
	"review_status" text DEFAULT 'pending' NOT NULL,
	"reviewed_by" text,
	"review_reason" text,
	"reviewed_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lora_loras_tenant_id_owner_kind_owner_id_name_version_unique" UNIQUE("tenant_id","owner_kind","owner_id","name","version")
);

--> statement-breakpoint
CREATE TABLE "mail_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"template_id" text NOT NULL,
	"version" integer NOT NULL,
	"layout" text,
	"body" text,
	"text" text,
	"messages" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "notify_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"source" text NOT NULL,
	"type" text NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"locale" text NOT NULL,
	"payload" jsonb NOT NULL,
	"dedup_key" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"provider_id" text,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "notify_digest_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"source" text NOT NULL,
	"type" text NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"mode" text NOT NULL,
	"locale" text NOT NULL,
	"timezone" text NOT NULL,
	"payload" jsonb NOT NULL,
	"dedup_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivery_id" uuid
);

--> statement-breakpoint
CREATE TABLE "notify_inbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"user_id" text NOT NULL,
	"type" text NOT NULL,
	"title" text,
	"body" text NOT NULL,
	"link" text,
	"data" jsonb,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "notify_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"type" text NOT NULL,
	"channel" text NOT NULL,
	"mode" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "notify_quiet_windows" (
	"user_id" text PRIMARY KEY NOT NULL,
	"timezone" text NOT NULL,
	"start" text NOT NULL,
	"end" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "notify_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"keys" jsonb,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sent_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "ops_status_message" (
	"chat_id" text PRIMARY KEY NOT NULL,
	"message_id" bigint,
	"states" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"alerts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payments_entitlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"feature" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_ref" text,
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_until" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "payments_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"mode" text DEFAULT 'payment' NOT NULL,
	"driver" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"title" text NOT NULL,
	"features" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"period_days" integer,
	"plan_ref" text,
	"subscription_ref" text,
	"subscription_state" text,
	"subscription_period_end" timestamp with time zone,
	"paid_payment_id" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "payments_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"driver" text NOT NULL,
	"provider_ref" text,
	"charge_ref" text,
	"state" text DEFAULT 'created' NOT NULL,
	"amount" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"received" bigint,
	"refunded" bigint DEFAULT 0 NOT NULL,
	"refunds" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checkout" jsonb,
	"proof" text,
	"expires_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "queue_inbound" (
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "queue_inbound_source_external_id_pk" PRIMARY KEY("source","external_id")
);

--> statement-breakpoint
CREATE TABLE "queue_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"priority" smallint DEFAULT 0 NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"last_error" text,
	"dedupe_key" text,
	"tenant_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "queue_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid,
	"actor" jsonb DEFAULT '{"type":"system","id":null}'::jsonb NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"dead_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "queue_schedules" (
	"name" text PRIMARY KEY NOT NULL,
	"cron" text NOT NULL,
	"kind" text NOT NULL,
	"next_run_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "rbac_role_permissions" (
	"role_id" uuid NOT NULL,
	"permission" text NOT NULL,
	CONSTRAINT "rbac_role_permissions_role_id_permission_pk" PRIMARY KEY("role_id","permission")
);

--> statement-breakpoint
CREATE TABLE "rbac_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"slug" text NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "rbac_user_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"role_id" uuid NOT NULL,
	"tenant_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "telegram_blocked" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" bigint NOT NULL,
	"chat_id" bigint NOT NULL,
	"reason" text DEFAULT 'blocked' NOT NULL,
	"blocked_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "telegram_bots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bot_id" bigint NOT NULL,
	"name" text NOT NULL,
	"username" text,
	"kind" text DEFAULT 'db' NOT NULL,
	"transport" text DEFAULT 'webhook' NOT NULL,
	"manager_bot_id" bigint,
	"owner_user_id" bigint,
	"token_sealed" text,
	"token_rotated_at" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "telegram_broadcasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"bot_id" bigint NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"audience" text NOT NULL,
	"audience_params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"message" jsonb NOT NULL,
	"paid" boolean DEFAULT false NOT NULL,
	"max_stars" integer,
	"cursor" text,
	"counts" jsonb DEFAULT '{"sent":0,"blocked":0,"notFound":0,"failed":0,"skipped":0,"paid":0,"rateLimited":0}'::jsonb NOT NULL,
	"last_error" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"checkpoint_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "telegram_sessions" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "tenancy_domains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"verification_token" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"checked_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenancy_domains_tenant_id_hostname_unique" UNIQUE("tenant_id","hostname")
);

--> statement-breakpoint
CREATE TABLE "tenancy_tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenancy_tenants_slug_unique" UNIQUE("slug")
);

--> statement-breakpoint
CREATE TABLE "webhooks_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"event" text NOT NULL,
	"body" text NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"response_code" integer,
	"duration_ms" integer,
	"error" text,
	"next_attempt_at" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhooks_deliveries_endpoint_id_event_id_unique" UNIQUE("endpoint_id","event_id")
);

--> statement-breakpoint
CREATE TABLE "webhooks_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"url" text NOT NULL,
	"events" jsonb NOT NULL,
	"description" text,
	"secret" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"failing" boolean DEFAULT false NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"failing_since" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "auth_identities" ADD CONSTRAINT "auth_identities_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "auth_recovery_codes" ADD CONSTRAINT "auth_recovery_codes_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "auth_totp" ADD CONSTRAINT "auth_totp_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "auth_trusted_browsers" ADD CONSTRAINT "auth_trusted_browsers_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payments_payments" ADD CONSTRAINT "payments_payments_order_id_payments_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."payments_orders"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rbac_role_permissions" ADD CONSTRAINT "rbac_role_permissions_role_id_rbac_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."rbac_roles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rbac_user_roles" ADD CONSTRAINT "rbac_user_roles_role_id_rbac_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."rbac_roles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tenancy_domains" ADD CONSTRAINT "tenancy_domains_tenant_id_tenancy_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenancy_tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "webhooks_deliveries" ADD CONSTRAINT "webhooks_deliveries_endpoint_id_webhooks_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhooks_endpoints"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "analytics_events_tenant_id_index" ON "analytics_events" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "analytics_events_tenant_id_name_at_index" ON "analytics_events" USING btree ("tenant_id","name","at");
--> statement-breakpoint
CREATE INDEX "analytics_events_tenant_id_actor_id_at_index" ON "analytics_events" USING btree ("tenant_id","actor_id","at");
--> statement-breakpoint
CREATE INDEX "analytics_exposures_tenant_id_index" ON "analytics_exposures" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "analytics_exposures_tenant_id_experiment_variant_index" ON "analytics_exposures" USING btree ("tenant_id","experiment","variant");
--> statement-breakpoint
CREATE INDEX "analytics_rollups_tenant_id_index" ON "analytics_rollups" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "analytics_rollups_tenant_id_name_bucket_bucket_start_index" ON "analytics_rollups" USING btree ("tenant_id","name","bucket","bucket_start");
--> statement-breakpoint
CREATE INDEX "api_idempotency_tenant_id_index" ON "api_idempotency" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "api_idempotency_tenant_id_caller_key_index" ON "api_idempotency" USING btree ("tenant_id","caller","key");
--> statement-breakpoint
CREATE INDEX "api_idempotency_expires_at_index" ON "api_idempotency" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX "api_keys_tenant_id_index" ON "api_keys" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_prefix_index" ON "api_keys" USING btree ("prefix");
--> statement-breakpoint
CREATE INDEX "api_keys_tenant_id_user_id_index" ON "api_keys" USING btree ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX "api_oauth_codes_tenant_id_index" ON "api_oauth_codes" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "api_oauth_tokens_tenant_id_index" ON "api_oauth_tokens" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "api_oauth_tokens_family_index" ON "api_oauth_tokens" USING btree ("family");
--> statement-breakpoint
CREATE INDEX "notes_tenant_id_index" ON "notes" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "approvals_requests_tenant_id_index" ON "approvals_requests" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "approvals_requests_tenant_id_state_kind_index" ON "approvals_requests" USING btree ("tenant_id","state","kind");
--> statement-breakpoint
CREATE INDEX "approvals_requests_tenant_id_created_at_index" ON "approvals_requests" USING btree ("tenant_id","created_at");
--> statement-breakpoint
CREATE INDEX "audit_events_tenant_id_index" ON "audit_events" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "audit_events_tenant_id_at_index" ON "audit_events" USING btree ("tenant_id","at");
--> statement-breakpoint
CREATE INDEX "audit_events_entity_entity_id_index" ON "audit_events" USING btree ("entity","entity_id");
--> statement-breakpoint
CREATE INDEX "audit_events_actor_id_at_index" ON "audit_events" USING btree ("actor_id","at");
--> statement-breakpoint
CREATE INDEX "auth_email_codes_tenant_id_index" ON "auth_email_codes" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "auth_email_codes_tenant_id_email_index" ON "auth_email_codes" USING btree ("tenant_id","email");
--> statement-breakpoint
CREATE INDEX "auth_identities_tenant_id_index" ON "auth_identities" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_identities_tenant_id_provider_subject_index" ON "auth_identities" USING btree ("tenant_id","provider","subject");
--> statement-breakpoint
CREATE INDEX "auth_identities_user_id_index" ON "auth_identities" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "auth_magic_links_tenant_id_index" ON "auth_magic_links" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "auth_magic_links_tenant_id_email_index" ON "auth_magic_links" USING btree ("tenant_id","email");
--> statement-breakpoint
CREATE INDEX "auth_recovery_codes_user_id_index" ON "auth_recovery_codes" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "auth_sessions_tenant_id_index" ON "auth_sessions" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "auth_sessions_user_id_index" ON "auth_sessions" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "auth_trusted_browsers_user_id_index" ON "auth_trusted_browsers" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "auth_users_tenant_id_index" ON "auth_users" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_users_tenant_id_email_index" ON "auth_users" USING btree ("tenant_id","email");
--> statement-breakpoint
CREATE INDEX "console_preferences_tenant_id_index" ON "console_preferences" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "console_preferences_tenant_id_user_id_key_index" ON "console_preferences" USING btree ("tenant_id","user_id","key");
--> statement-breakpoint
CREATE INDEX "gpu_cost_ledger_at_index" ON "gpu_cost_ledger" USING btree ("at");
--> statement-breakpoint
CREATE INDEX "gpu_hosts_state_index" ON "gpu_hosts" USING btree ("state");
--> statement-breakpoint
CREATE INDEX "llm_calls_tenant_id_index" ON "llm_calls" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "llm_calls_started_at_index" ON "llm_calls" USING btree ("started_at");
--> statement-breakpoint
CREATE INDEX "llm_calls_task_started_at_index" ON "llm_calls" USING btree ("task","started_at");
--> statement-breakpoint
CREATE INDEX "llm_calls_profile_started_at_index" ON "llm_calls" USING btree ("profile","started_at");
--> statement-breakpoint
CREATE INDEX "llm_calls_driver_model_started_at_index" ON "llm_calls" USING btree ("driver","model","started_at");
--> statement-breakpoint
CREATE INDEX "lora_loras_tenant_id_index" ON "lora_loras" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "lora_loras_tenant_id_base_model_review_status_index" ON "lora_loras" USING btree ("tenant_id","base_model","review_status");
--> statement-breakpoint
CREATE INDEX "mail_templates_tenant_id_index" ON "mail_templates" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "mail_templates_template_id_tenant_id_version_index" ON "mail_templates" USING btree ("template_id","tenant_id","version");
--> statement-breakpoint
CREATE INDEX "mail_templates_template_id_index" ON "mail_templates" USING btree ("template_id");
--> statement-breakpoint
CREATE INDEX "notify_deliveries_tenant_id_index" ON "notify_deliveries" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "notify_deliveries_source_user_id_channel_address_index" ON "notify_deliveries" USING btree ("source","user_id","channel","address");
--> statement-breakpoint
CREATE INDEX "notify_deliveries_dedup_key_created_at_index" ON "notify_deliveries" USING btree ("dedup_key","created_at");
--> statement-breakpoint
CREATE INDEX "notify_deliveries_user_id_channel_sent_at_index" ON "notify_deliveries" USING btree ("user_id","channel","sent_at");
--> statement-breakpoint
CREATE INDEX "notify_deliveries_state_available_at_index" ON "notify_deliveries" USING btree ("state","available_at");
--> statement-breakpoint
CREATE INDEX "notify_digest_items_tenant_id_index" ON "notify_digest_items" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "notify_digest_items_source_user_id_channel_address_index" ON "notify_digest_items" USING btree ("source","user_id","channel","address");
--> statement-breakpoint
CREATE INDEX "notify_digest_items_mode_delivery_id_created_at_index" ON "notify_digest_items" USING btree ("mode","delivery_id","created_at");
--> statement-breakpoint
CREATE INDEX "notify_digest_items_dedup_key_created_at_index" ON "notify_digest_items" USING btree ("dedup_key","created_at");
--> statement-breakpoint
CREATE INDEX "notify_inbox_tenant_id_index" ON "notify_inbox" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "notify_inbox_user_id_read_at_index" ON "notify_inbox" USING btree ("user_id","read_at");
--> statement-breakpoint
CREATE INDEX "notify_inbox_user_id_created_at_index" ON "notify_inbox" USING btree ("user_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "notify_preferences_user_id_type_channel_index" ON "notify_preferences" USING btree ("user_id","type","channel");
--> statement-breakpoint
CREATE INDEX "notify_subscriptions_tenant_id_index" ON "notify_subscriptions" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "notify_subscriptions_channel_address_index" ON "notify_subscriptions" USING btree ("channel","address");
--> statement-breakpoint
CREATE INDEX "notify_subscriptions_user_id_channel_index" ON "notify_subscriptions" USING btree ("user_id","channel");
--> statement-breakpoint
CREATE INDEX "payments_entitlements_tenant_id_index" ON "payments_entitlements" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "payments_entitlements_tenant_id_subject_type_subject_id_feature_index" ON "payments_entitlements" USING btree ("tenant_id","subject_type","subject_id","feature");
--> statement-breakpoint
CREATE INDEX "payments_entitlements_source_source_ref_index" ON "payments_entitlements" USING btree ("source","source_ref");
--> statement-breakpoint
CREATE INDEX "payments_orders_tenant_id_index" ON "payments_orders" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "payments_orders_tenant_id_subject_type_subject_id_index" ON "payments_orders" USING btree ("tenant_id","subject_type","subject_id");
--> statement-breakpoint
CREATE INDEX "payments_orders_driver_subscription_ref_index" ON "payments_orders" USING btree ("driver","subscription_ref");
--> statement-breakpoint
CREATE INDEX "payments_orders_state_created_at_index" ON "payments_orders" USING btree ("state","created_at");
--> statement-breakpoint
CREATE INDEX "payments_payments_tenant_id_index" ON "payments_payments" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_payments_driver_provider_ref_index" ON "payments_payments" USING btree ("driver","provider_ref");
--> statement-breakpoint
CREATE INDEX "payments_payments_driver_charge_ref_index" ON "payments_payments" USING btree ("driver","charge_ref");
--> statement-breakpoint
CREATE INDEX "payments_payments_driver_state_created_at_index" ON "payments_payments" USING btree ("driver","state","created_at");
--> statement-breakpoint
CREATE INDEX "payments_payments_order_id_index" ON "payments_payments" USING btree ("order_id");
--> statement-breakpoint
CREATE INDEX "payments_payments_proof_index" ON "payments_payments" USING btree ("proof");
--> statement-breakpoint
CREATE INDEX "queue_inbound_received_at_index" ON "queue_inbound" USING btree ("received_at");
--> statement-breakpoint
CREATE INDEX "queue_jobs_tenant_id_index" ON "queue_jobs" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "queue_jobs_state_priority_run_at_index" ON "queue_jobs" USING btree ("state","priority","run_at");
--> statement-breakpoint
CREATE INDEX "queue_jobs_state_lease_until_index" ON "queue_jobs" USING btree ("state","lease_until");
--> statement-breakpoint
CREATE INDEX "queue_jobs_kind_dedupe_key_index" ON "queue_jobs" USING btree ("kind","dedupe_key");
--> statement-breakpoint
CREATE INDEX "queue_outbox_tenant_id_index" ON "queue_outbox" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "queue_outbox_delivered_at_available_at_index" ON "queue_outbox" USING btree ("delivered_at","available_at");
--> statement-breakpoint
CREATE INDEX "rbac_roles_tenant_id_index" ON "rbac_roles" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "rbac_user_roles_tenant_id_index" ON "rbac_user_roles" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "rbac_user_roles_user_id_index" ON "rbac_user_roles" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_blocked_bot_id_chat_id_index" ON "telegram_blocked" USING btree ("bot_id","chat_id");
--> statement-breakpoint
CREATE INDEX "telegram_bots_tenant_id_index" ON "telegram_bots" USING btree ("tenant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_bots_bot_id_index" ON "telegram_bots" USING btree ("bot_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_bots_tenant_id_name_index" ON "telegram_bots" USING btree ("tenant_id","name");
--> statement-breakpoint
CREATE INDEX "telegram_bots_manager_bot_id_index" ON "telegram_bots" USING btree ("manager_bot_id");
--> statement-breakpoint
CREATE INDEX "telegram_broadcasts_tenant_id_index" ON "telegram_broadcasts" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "telegram_broadcasts_tenant_id_status_index" ON "telegram_broadcasts" USING btree ("tenant_id","status");
--> statement-breakpoint
CREATE INDEX "telegram_broadcasts_bot_id_status_index" ON "telegram_broadcasts" USING btree ("bot_id","status");
--> statement-breakpoint
CREATE INDEX "tenancy_domains_tenant_id_index" ON "tenancy_domains" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "webhooks_deliveries_tenant_id_index" ON "webhooks_deliveries" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "webhooks_deliveries_tenant_id_endpoint_id_created_at_index" ON "webhooks_deliveries" USING btree ("tenant_id","endpoint_id","created_at");
--> statement-breakpoint
CREATE INDEX "webhooks_deliveries_tenant_id_status_index" ON "webhooks_deliveries" USING btree ("tenant_id","status");
--> statement-breakpoint
CREATE INDEX "webhooks_endpoints_tenant_id_index" ON "webhooks_endpoints" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "webhooks_endpoints_tenant_id_active_index" ON "webhooks_endpoints" USING btree ("tenant_id","active");
