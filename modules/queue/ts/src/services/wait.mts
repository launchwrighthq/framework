// The wait and resume API of contracts/jobs/states.json: WaitFor, suspend and resume.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import { checkEvent, type Wake } from '../drivers/queue/contract.mts';
import { inbound, jobs } from '../schema.mts';
import { rowsOf, stamp } from './sql.mts';

/** The `source` of an inbound row that keeps a resume event with no waiting job. The Python queue uses the same. */
export const RESUME_SOURCE = 'queue.resume';

/**
 * A handler throws it to give up the lease until `event` happens. The job goes to `waiting` and the
 * attempt does not count. `resume(event)` makes it due again, and `until` or `afterMs` ends the
 * wait without the event. The handler then runs again from its start.
 */
export class WaitFor extends LaunchwrightError {
  readonly event: string;
  readonly until: Date | null;
  readonly afterMs: number | null;

  constructor(event: string, opts: { until?: Date; afterMs?: number; cause?: unknown } = {}) {
    super('queue.job.waiting', `The job waits for event "${checkEvent(event)}".`, { cause: opts.cause, context: { event } });
    this.event = event;
    this.until = opts.until ?? null;
    this.afterMs = opts.afterMs === undefined ? null : Math.max(0, Math.round(opts.afterMs));
  }

  /** The end of the wait from `until` or `afterMs`, or null for no end. */
  end(now: number): Date | null {
    if (this.until !== null) return this.until;
    return this.afterMs === null ? null : new Date(now + this.afterMs);
  }
}

/** The advisory lock key that serializes `suspend` and `resume` of one event, with the job table name of `db`. The Python queue uses the same. */
function eventLock(db: Db, event: string): SQL {
  return sql`select pg_advisory_xact_lock(hashtextextended(${`${RESUME_SOURCE}:${db.tableName('queue', 'jobs')}:${event}`}, 0))`;
}

interface WakeRow {
  id: string;
  kind: string;
  generation: number;
  payload?: unknown;
}

function wakesOf(rows: WakeRow[]): Wake[] {
  return rows.map((r) => ({ id: String(r.id), kind: r.kind, generation: Number(r.generation), ...(r.payload === undefined ? {} : { payload: r.payload }) }));
}

/**
 * Resumes the jobs that wait for `event` in `db`, which may be the caller's transaction. A paused job
 * that waits for it keeps its pause, and resume of the pause then queues it. With no such job, the
 * event goes to the inbound table, so a `suspend` that comes later finds it. Returns the woken jobs.
 */
export async function resumeEvent(db: Db, event: string, now: SQL = sql`now()`): Promise<Wake[]> {
  checkEvent(event);
  return db.transaction(async (tx) => {
    await tx.execute(eventLock(tx, event));
    const rows = rowsOf<WakeRow>(
      await tx.execute(sql`with woken as (
          update ${jobs} set state = 'queued', run_at = ${now}, lease_owner = null, lease_until = null,
            generation = generation + 1, updated_at = ${now}
          where state = 'waiting' and lease_owner = ${event} returning id, kind, generation, payload
        ), held as (
          update ${jobs} set paused_from = 'queued', lease_owner = null, lease_until = null, updated_at = ${now}
          where state = 'paused' and paused_from = 'waiting' and lease_owner = ${event} returning id
        ), kept as (
          insert into ${inbound} (source, external_id, received_at)
          select ${RESUME_SOURCE}, ${event}, ${now} where not exists (select 1 from woken) and not exists (select 1 from held)
          on conflict (source, external_id) do update set received_at = excluded.received_at returning 1
        )
        select id, kind, generation, payload from woken`),
    );
    return wakesOf(rows);
  });
}

/** The states that end a job. A move to one of them resumes the `notify` event of the job. */
export const ENDED_STATES: readonly string[] = ['succeeded', 'dead', 'cancelled'];

/**
 * Resumes the `notify` event of each job that `ended` lists in an end state, in `db`: the
 * transaction of the move. The event lock comes after the row lock of the job. Returns the woken jobs.
 */
export async function resumeEnded(db: Db, ended: ReadonlyArray<{ state: string; notify: string | null }>, now: SQL): Promise<Wake[]> {
  const events = new Set(ended.filter((row) => row.notify !== null && ENDED_STATES.includes(row.state)).map((row) => row.notify as string));
  const wakes: Wake[] = [];
  for (const event of events) wakes.push(...(await resumeEvent(db, event, now)));
  return wakes;
}

/**
 * Moves a running job to `waiting` on `event` with the attempt given back. A resume event that came
 * first queues the job at once and is used up. Returns the wake of a queued job, or null.
 * Throws `queue.job.state` when the job is not running under the lease of `owner`.
 */
export async function suspendJob(db: Db, id: string, event: string, until: Date | null, owner: string | undefined, now: SQL): Promise<Wake | null> {
  checkEvent(event);
  return db.transaction(async (tx) => {
    await tx.execute(eventLock(tx, event));
    const early = rowsOf<Record<string, unknown>>(
      await tx.execute(sql`delete from ${inbound} where source = ${RESUME_SOURCE} and external_id = ${event} returning external_id`),
    );
    const sets = early.length > 0
      ? sql`state = 'queued', run_at = ${now}, lease_owner = null, lease_until = null, generation = generation + 1`
      : sql`state = 'waiting', lease_owner = ${event}, lease_until = ${stamp(until)}`;
    const rows = rowsOf<WakeRow>(
      await tx.execute(sql`update ${jobs} set ${sets}, attempts = attempts - 1, updated_at = ${now}
        where id = ${id} and state = 'running' ${owner === undefined ? sql`` : sql`and lease_owner = ${owner}`}
        returning id, kind, generation`),
    );
    if (rows.length === 0) {
      throw new LaunchwrightError('queue.job.state', `Cannot suspend job ${id}: it is not running under this lease. It was cancelled, or its lease ended.`, {
        context: { id, action: 'suspend' },
      });
    }
    return early.length > 0 ? (wakesOf(rows)[0] ?? null) : null;
  });
}
