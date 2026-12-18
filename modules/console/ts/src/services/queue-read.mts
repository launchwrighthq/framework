// The reads of the queue page: jobs by state and kind, and one job with its effects.
// `@launchwrighthq/queue` is an optional peer of console, so the reads take the tables `queue.jobs`
// and `queue.effects` by SQL under the table map of the Db.
import type { Db } from '@launchwrighthq/db';
import { sql, type SQL } from 'drizzle-orm';
import type { QueueEffectState, QueueJobState } from './queue-rules.mts';
import type { EscalatedEffectPageView, QueueEffectView, QueueFiguresView, QueueJobPageView, QueueJobRowView, QueueJobView } from './queue-wire.mts';

/** The jobs an operator may see: the jobs of the tenant, and the system jobs (no tenant) with `system`. */
export interface QueueScope {
  tenantId: string;
  system: boolean;
}

export interface JobQuery {
  state?: QueueJobState | undefined;
  kind?: string | undefined;
  page: number;
  pageSize: number;
}

type Row = Record<string, unknown>;

export function rowsOf(result: unknown): Row[] {
  return (result as { rows: Row[] }).rows;
}

export const jobsTable = (db: Db): SQL => sql`${sql.identifier(db.tableName('queue', 'jobs'))}`;
export const effectsTable = (db: Db): SQL => sql`${sql.identifier(db.tableName('queue', 'effects'))}`;

/** The condition that keeps the jobs of `scope`, on the job table under the alias `j`. */
export function visible(scope: QueueScope): SQL {
  const own = sql`j.tenant_id::text = ${scope.tenantId}`;
  return scope.system ? sql`(${own} or j.tenant_id is null)` : own;
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return (value instanceof Date ? value : new Date(String(value))).toISOString();
}

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

const JOB_ROW = sql`j.id, j.kind, j.state, j.attempts, j.max_attempts, j.tenant_id, j.run_at, j.created_at, j.updated_at, j.last_error, j.cancel_requested_at`;

function jobRow(r: Row): QueueJobRowView {
  return {
    id: String(r.id),
    kind: String(r.kind),
    state: r.state as QueueJobState,
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    tenantId: text(r.tenant_id),
    runAt: iso(r.run_at),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    lastError: text(r.last_error),
    cancelRequestedAt: iso(r.cancel_requested_at),
  };
}

function effectRow(r: Row): QueueEffectView {
  const state = r.state as QueueEffectState;
  return {
    id: String(r.id),
    jobId: text(r.job_id),
    name: String(r.name),
    key: String(r.key),
    state,
    policy: String(r.policy),
    payload: r.payload ?? null,
    result: r.result ?? null,
    lastError: text(r.last_error),
    calls: Number(r.calls),
    checks: Number(r.checks),
    nextCheckAt: iso(r.next_check_at),
    holder: text(r.holder),
    createdAt: iso(r.created_at),
    submittedAt: iso(r.submitted_at),
    settledAt: iso(r.settled_at),
    escalated: state === 'uncertain' && (r.next_check_at === null || r.next_check_at === undefined),
  };
}

function filters(scope: QueueScope, q: Pick<JobQuery, 'state' | 'kind'>): SQL {
  const parts = [visible(scope)];
  if (q.state !== undefined) parts.push(sql`j.state = ${q.state}`);
  if (q.kind !== undefined) parts.push(sql`j.kind = ${q.kind}`);
  return sql.join(parts, sql` and `);
}

/** One page of jobs, newest first, with the count of every match. */
export async function listJobs(db: Db, scope: QueueScope, q: JobQuery): Promise<QueueJobPageView> {
  const where = filters(scope, q);
  const rows = rowsOf(
    await db.execute(sql`select ${JOB_ROW} from ${jobsTable(db)} j where ${where}
      order by j.created_at desc, j.id desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`),
  );
  const [count] = rowsOf(await db.execute(sql`select count(*)::int as n from ${jobsTable(db)} j where ${where}`));
  return { rows: rows.map(jobRow), total: Number(count?.n ?? 0) };
}

const HOUR_MS = 3_600_000;
/** The hours of each period of `jobFigures`. */
export const FIGURE_HOURS = 24;

/**
 * The jobs that wait or run now, and the jobs that ended as done, failed or dead in the last 24 hours
 * and in the 24 hours before. The end time of a job is its `updated_at`.
 */
export async function jobFigures(db: Db, scope: QueueScope, now: Date): Promise<QueueFiguresView> {
  const start = new Date(now.getTime() - FIGURE_HOURS * HOUR_MS);
  const before = new Date(start.getTime() - FIGURE_HOURS * HOUR_MS);
  const ended = (state: string, from: Date, to: Date): SQL =>
    sql`(count(*) filter (where j.state = ${state} and j.updated_at >= ${from.toISOString()}::timestamptz and j.updated_at < ${to.toISOString()}::timestamptz))::int`;
  const [r] = rowsOf(
    await db.execute(sql`select
      (count(*) filter (where j.state = 'queued'))::int as queued,
      (count(*) filter (where j.state = 'running'))::int as running,
      (count(*) filter (where j.state = 'waiting'))::int as waiting,
      ${ended('succeeded', start, now)} as succeeded, ${ended('failed', start, now)} as failed, ${ended('dead', start, now)} as dead,
      ${ended('succeeded', before, start)} as prior_succeeded, ${ended('failed', before, start)} as prior_failed, ${ended('dead', before, start)} as prior_dead
      from ${jobsTable(db)} j where ${visible(scope)}`),
  );
  const n = (key: string): number => Number(r?.[key] ?? 0);
  return {
    hours: FIGURE_HOURS,
    queued: n('queued'),
    running: n('running'),
    waiting: n('waiting'),
    current: { succeeded: n('succeeded'), failed: n('failed'), dead: n('dead') },
    prior: { succeeded: n('prior_succeeded'), failed: n('prior_failed'), dead: n('prior_dead') },
  };
}

/** The job kinds the operator can see, for the kind filter. */
export async function jobKinds(db: Db, scope: QueueScope): Promise<string[]> {
  const rows = rowsOf(await db.execute(sql`select distinct j.kind from ${jobsTable(db)} j where ${visible(scope)} order by j.kind`));
  return rows.map((r) => String(r.kind));
}

const EFFECT_ROW = sql`e.id, e.job_id, e.name, e.key, e.state, e.policy, e.payload, e.result, e.last_error, e.calls, e.checks,
  e.next_check_at, e.holder, e.created_at, e.submitted_at, e.settled_at`;

/** The effects of a job, oldest first. */
export async function effectsOf(db: Db, jobId: string): Promise<QueueEffectView[]> {
  const rows = rowsOf(await db.execute(sql`select ${EFFECT_ROW} from ${effectsTable(db)} e where e.job_id = ${jobId} order by e.created_at, e.id`));
  return rows.map(effectRow);
}

/**
 * The escalated effects across jobs, oldest first: `uncertain` with no check
 * planned. An effect with no job (an outbox listener) has no tenant, so only `system` sees it.
 */
export async function escalatedEffects(db: Db, scope: QueueScope, q: Pick<JobQuery, 'page' | 'pageSize'>): Promise<EscalatedEffectPageView> {
  const where = sql`e.state = 'uncertain' and e.next_check_at is null and ${visible(scope)}`;
  const from = sql`${effectsTable(db)} e left join ${jobsTable(db)} j on j.id = e.job_id`;
  const rows = rowsOf(
    await db.execute(sql`select ${EFFECT_ROW}, j.kind as job_kind, j.state as job_state from ${from} where ${where}
      order by e.created_at, e.id limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`),
  );
  const [count] = rowsOf(await db.execute(sql`select count(*)::int as n from ${from} where ${where}`));
  return {
    rows: rows.map((r) => ({ ...effectRow(r), jobKind: text(r.job_kind), jobState: r.job_state === null ? null : (r.job_state as QueueJobState) })),
    total: Number(count?.n ?? 0),
  };
}

/** One job with its payload, result, lease and effects. Undefined when the scope does not hold it. */
export async function jobDetail(db: Db, scope: QueueScope, id: string): Promise<QueueJobView | undefined> {
  const [r] = rowsOf(
    await db.execute(sql`select ${JOB_ROW}, j.payload, j.result, j.priority, j.dedupe_key, j.lease_owner, j.lease_until,
      j.lease_losses, j.paused_from from ${jobsTable(db)} j where j.id = ${id} and ${visible(scope)}`),
  );
  if (r === undefined) return undefined;
  return {
    ...jobRow(r),
    payload: r.payload ?? null,
    result: r.result ?? null,
    priority: Number(r.priority),
    dedupeKey: text(r.dedupe_key),
    leaseOwner: text(r.lease_owner),
    leaseUntil: iso(r.lease_until),
    leaseLosses: Number(r.lease_losses ?? 0),
    pausedFrom: text(r.paused_from),
    effects: await effectsOf(db, id),
  };
}
