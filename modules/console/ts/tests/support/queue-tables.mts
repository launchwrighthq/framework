// The job table and the effect ledger of the `queue` module as plain SQL, and
// factories for their rows. The reads of console take these tables by SQL.
import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';

export async function createQueueTables(db: Db): Promise<void> {
  await db.execute(sql`create table queue_jobs (
    id uuid primary key, kind text not null, payload jsonb not null default '{}'::jsonb, state text not null default 'queued',
    priority smallint not null default 0, run_at timestamptz not null default now(), attempts integer not null default 0,
    max_attempts integer not null default 5, lease_owner text, lease_until timestamptz, last_error text, dedupe_key text,
    tenant_id uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
    result jsonb, paused_from text, cancel_requested_at timestamptz, lease_losses integer not null default 0,
    generation integer not null default 0, notify text)`);
  await db.execute(sql`create table queue_inbound (
    source text not null, external_id text not null, received_at timestamptz not null default now(), primary key (source, external_id))`);
  await db.execute(sql`create table queue_effects (
    id uuid primary key, job_id uuid, name text not null, key text not null, state text not null,
    policy text not null default 'reconcile', payload jsonb not null default '{}'::jsonb, result jsonb, last_error text,
    calls integer not null default 0, checks integer not null default 0, next_check_at timestamptz, holder text,
    created_at timestamptz not null default now(), submitted_at timestamptz, settled_at timestamptz, unique (name, key))`);
}

export interface JobRow {
  id: string;
  kind?: string;
  state?: string;
  tenantId?: string | null;
  attempts?: number;
  leaseOwner?: string | null;
  lastError?: string | null;
  result?: unknown;
  createdAt?: string;
  /** Default: the database time. */
  updatedAt?: string;
  leaseLosses?: number;
  generation?: number;
  pausedFrom?: string | null;
  notify?: string | null;
}

export async function insertJob(db: Db, j: JobRow): Promise<void> {
  await db.execute(sql`insert into queue_jobs (id, kind, state, tenant_id, attempts, lease_owner, last_error, result, created_at,
      updated_at, lease_losses, generation, paused_from, notify)
    values (${j.id}, ${j.kind ?? 'report.send'}, ${j.state ?? 'queued'}, ${j.tenantId ?? null}, ${j.attempts ?? 0}, ${j.leaseOwner ?? null},
      ${j.lastError ?? null}, ${j.result === undefined ? null : JSON.stringify(j.result)}::jsonb, ${j.createdAt ?? '2026-11-16T10:00:00Z'},
      coalesce(${j.updatedAt ?? null}::timestamptz, now()), ${j.leaseLosses ?? 0}, ${j.generation ?? 0}, ${j.pausedFrom ?? null}, ${j.notify ?? null})`);
}

export interface EffectRow {
  id: string;
  /** Null: an effect of an outbox listener, with no job. */
  jobId: string | null;
  name?: string;
  key: string;
  state: string;
  policy?: string;
  result?: unknown;
  nextCheckAt?: string | null;
  createdAt?: string;
}

export async function insertEffect(db: Db, e: EffectRow): Promise<void> {
  await db.execute(sql`insert into queue_effects (id, job_id, name, key, state, policy, result, next_check_at, calls, created_at)
    values (${e.id}, ${e.jobId}, ${e.name ?? 'report.upload'}, ${e.key}, ${e.state}, ${e.policy ?? 'reconcile'},
      ${e.result === undefined ? null : JSON.stringify(e.result)}::jsonb, ${e.nextCheckAt ?? null}, 1,
      coalesce(${e.createdAt ?? null}::timestamptz, now()))`);
}
