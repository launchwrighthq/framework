"""Test helpers of launchwright-queue: the contract suites, the table DDL and ``bind_queue``."""

from launchwright.queue.testing.bind import BoundQueue, bind_queue
from launchwright.queue.testing.contract import (
    QUEUE_AFFINITY_CONTRACT,
    QUEUE_CONTRACT,
    QUEUE_WAIT_CONTRACT,
)
from launchwright.queue.testing.notify_contract import QUEUE_NOTIFY_CONTRACT


def jobs_table_sql(table: str, pauses_table: str = "queue_pauses") -> list[str]:
    """The job table of contracts/jobs/table.json and its partial indexes, under ``table``, and
    the kind pause table ``queue.pauses`` that the claim reads, under ``pauses_table``.

    Projects get the tables from ``lw db migrate``. Tests that run without TS use this.
    """
    return [
        f"""CREATE TABLE IF NOT EXISTS "{table}" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "payload" jsonb NOT NULL DEFAULT '{{}}'::jsonb,
  "state" text NOT NULL DEFAULT 'queued',
  "priority" smallint NOT NULL DEFAULT 0,
  "run_at" timestamp with time zone NOT NULL DEFAULT now(),
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 5,
  "lease_owner" text,
  "lease_until" timestamp with time zone,
  "last_error" text,
  "dedupe_key" text,
  "tenant_id" uuid,
  "lease_losses" integer NOT NULL DEFAULT 0,
  "cancel_requested_at" timestamp with time zone,
  "paused_from" text,
  "result" jsonb,
  "generation" integer NOT NULL DEFAULT 0,
  "state_data" jsonb,
  "affinity" text,
  "notify" text,
  "trace" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
)""",
        f'CREATE INDEX IF NOT EXISTS "{table}_claim" ON "{table}" ("priority" DESC, "run_at")'
        " WHERE \"state\" IN ('queued', 'failed')",
        f'CREATE INDEX IF NOT EXISTS "{table}_lease" ON "{table}" ("lease_until")'
        " WHERE \"state\" = 'running'",
        f'CREATE UNIQUE INDEX IF NOT EXISTS "{table}_dedupe" ON "{table}" ("kind", "dedupe_key")'
        " WHERE \"dedupe_key\" IS NOT NULL"
        " AND \"state\" IN ('queued', 'running', 'failed', 'waiting', 'paused')",
        f'CREATE INDEX IF NOT EXISTS "{table}_ended" ON "{table}" ("updated_at")'
        " WHERE \"state\" IN ('succeeded', 'dead', 'cancelled')",
        f"""CREATE TABLE IF NOT EXISTS "{pauses_table}" (
  "pattern" text PRIMARY KEY,
  "actor_id" text NOT NULL,
  "reason" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
)""",
    ]


def effects_table_sql(table: str) -> list[str]:
    """The effect ledger (``queue.effects``) under ``table``, as ``ts/src/schema.mts``
    has it: ``job_id`` is null for an outbox listener effect and a reserve with no job."""
    return [
        f"""CREATE TABLE IF NOT EXISTS "{table}" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "job_id" uuid,
  "name" text NOT NULL,
  "key" text NOT NULL,
  "state" text NOT NULL DEFAULT 'reserved',
  "policy" text NOT NULL DEFAULT 'reconcile',
  "payload" jsonb NOT NULL DEFAULT '{{}}'::jsonb,
  "result" jsonb,
  "last_error" text,
  "calls" integer NOT NULL DEFAULT 0,
  "checks" integer NOT NULL DEFAULT 0,
  "next_check_at" timestamp with time zone,
  "holder" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "submitted_at" timestamp with time zone,
  "settled_at" timestamp with time zone
)""",
        f'CREATE UNIQUE INDEX IF NOT EXISTS "{table}_name_key" ON "{table}" ("name", "key")',
        f'CREATE INDEX IF NOT EXISTS "{table}_job" ON "{table}" ("job_id")',
        f'CREATE INDEX IF NOT EXISTS "{table}_check" ON "{table}" ("next_check_at")'
        " WHERE \"state\" = 'uncertain'",
        f'CREATE INDEX IF NOT EXISTS "{table}_settled" ON "{table}" ("settled_at")'
        " WHERE \"state\" IN ('confirmed', 'failed')",
    ]


def outbox_table_sql(table: str) -> list[str]:
    """The outbox table of ``ts/src/schema.mts`` (``queue.outbox``) under ``table``, its ordering
    index, and its deliveries table (``queue.outbox_deliveries``) under ``<table>_deliveries``."""
    return [
        f"""CREATE TABLE IF NOT EXISTS "{table}" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "version" integer NOT NULL DEFAULT 1,
  "occurred_at" timestamp with time zone NOT NULL DEFAULT now(),
  "tenant_id" uuid,
  "actor" jsonb NOT NULL DEFAULT '{{"type":"system","id":null}}'::jsonb,
  "payload" jsonb NOT NULL DEFAULT '{{}}'::jsonb,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "available_at" timestamp with time zone NOT NULL DEFAULT now(),
  "lease_until" timestamp with time zone,
  "delivered_at" timestamp with time zone,
  "dead_at" timestamp with time zone,
  "ordering_key" text,
  "trace" jsonb
)""",
        f'CREATE INDEX IF NOT EXISTS "{table}_ordering"'
        f' ON "{table}" ("ordering_key", "occurred_at")'
        ' WHERE "ordering_key" IS NOT NULL AND "delivered_at" IS NULL AND "dead_at" IS NULL',
        f'CREATE INDEX IF NOT EXISTS "{table}_delivered"'
        f' ON "{table}" ("delivered_at", "available_at")',
        f'CREATE INDEX IF NOT EXISTS "{table}_dead" ON "{table}" ("dead_at")'
        ' WHERE "dead_at" IS NOT NULL',
        f"""CREATE TABLE IF NOT EXISTS "{table}_deliveries" (
  "event_id" uuid NOT NULL REFERENCES "{table}" ("id") ON DELETE CASCADE,
  "listener" text NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "delivered_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("event_id", "listener")
)""",
    ]


def inbound_table_sql(table: str) -> list[str]:
    """The inbound table of ``ts/src/schema.mts`` (``queue.inbound``), under ``table``."""
    return [
        f"""CREATE TABLE IF NOT EXISTS "{table}" (
  "source" text NOT NULL,
  "external_id" text NOT NULL,
  "received_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("source", "external_id")
)""",
        f'CREATE INDEX IF NOT EXISTS "{table}_received" ON "{table}" ("received_at")',
    ]


def schedules_table_sql(table: str) -> list[str]:
    """The schedule table of ``ts/src/schema.mts`` (``queue.schedules``), under ``table``."""
    return [
        f"""CREATE TABLE IF NOT EXISTS "{table}" (
  "name" text PRIMARY KEY,
  "cron" text NOT NULL,
  "kind" text NOT NULL,
  "next_run_at" timestamp with time zone,
  "last_run_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
)"""
    ]


__all__ = [
    "QUEUE_AFFINITY_CONTRACT",
    "QUEUE_CONTRACT",
    "QUEUE_NOTIFY_CONTRACT",
    "QUEUE_WAIT_CONTRACT",
    "BoundQueue",
    "bind_queue",
    "effects_table_sql",
    "inbound_table_sql",
    "jobs_table_sql",
    "outbox_table_sql",
    "schedules_table_sql",
]
