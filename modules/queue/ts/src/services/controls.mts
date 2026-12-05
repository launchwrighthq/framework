// The operator controls on the job table: cancel, pause, resume, kind pauses and replay.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import type { Wake } from '../drivers/queue/contract.mts';
import { jobs, pauses } from '../schema.mts';
import { rowsOf } from './sql.mts';
import { resumeEnded } from './wait.mts';

/** What `cancel` did: a job that was not running is `cancelled`, a running one gets a cancel request. */
export type CancelOutcome = 'cancelled' | 'requested';

/** A kind pause of table `queue.pauses`. */
export interface KindPause {
  pattern: string;
  actorId: string;
  reason: string;
  createdAt: Date;
}

const PATTERN = /^[a-z0-9_.*]{1,200}$/;

function stateError(id: string, action: string, why: string): LaunchwrightError {
  return new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id}: ${why}.`, { context: { id, action } });
}

interface Moved {
  id: string;
  kind: string;
  state: string;
  generation: number;
  notify: string | null;
}

async function moved(db: Db, query: SQL): Promise<Moved | undefined> {
  return rowsOf<Moved>(await db.execute(query))[0];
}

function wakeOf(row: Moved): Wake {
  return { id: String(row.id), kind: row.kind, generation: Number(row.generation) };
}

/** The SQL condition "no kind pause matches the kind of the job row". A pattern `*` matches any text. */
export function notPaused(kind: SQL): SQL {
  return sql`not exists (select 1 from ${pauses} p where ${kind} like replace(replace(p.pattern, '_', '\\_'), '*', '%'))`;
}

/**
 * Cancels a job. A queued, failed, waiting or paused job goes to `cancelled` and resumes its
 * `notify` event in the same transaction. A running job gets `cancel_requested_at`, and the worker
 * stops it at the next heartbeat. Throws `queue.job.state` for a terminal job. Returns the
 * outcome and the wakes of the jobs that the event resumed.
 */
export async function cancelJob(db: Db, id: string, now: SQL): Promise<{ outcome: CancelOutcome; wakes: Wake[] }> {
  return db.transaction(async (tx) => {
    const row = await moved(tx, cancelSql(id, now));
    if (!row) throw stateError(id, 'cancel', 'it is in a terminal state');
    return { outcome: row.state === 'running' ? 'requested' : 'cancelled', wakes: await resumeEnded(tx, [row], now) };
  });
}

/** The cancel statement of `cancelJob`. */
function cancelSql(id: string, now: SQL): SQL {
  return sql`update ${jobs} set
        state = case when state = 'running' then state else 'cancelled' end,
        cancel_requested_at = case when state = 'running' then coalesce(cancel_requested_at, ${now}) else cancel_requested_at end,
        paused_from = case when state = 'running' then paused_from else null end,
        lease_owner = case when state = 'running' then lease_owner else null end,
        lease_until = case when state = 'running' then lease_until else null end,
        updated_at = ${now}
      where id = ${id} and state in ('queued', 'running', 'failed', 'waiting', 'paused')
      returning id, kind, state, generation, notify`;
}

/**
 * Moves a running job whose cancel request the worker saw to `cancelled`, and resumes its `notify`
 * event in the same transaction. Returns the wakes of the jobs that the event resumed.
 */
export async function stopCancelledJob(db: Db, id: string, owner: string | undefined, now: SQL): Promise<Wake[]> {
  return db.transaction(async (tx) => {
    const row = await moved(
      tx,
      sql`update ${jobs} set state = 'cancelled', lease_owner = null, lease_until = null, updated_at = ${now}
        where id = ${id} and state = 'running' and cancel_requested_at is not null ${owner === undefined ? sql`` : sql`and lease_owner = ${owner}`}
        returning id, kind, state, generation, notify`,
    );
    if (!row) throw stateError(id, 'stop', 'it is not running under this lease with a cancel request');
    return resumeEnded(tx, [row], now);
  });
}

/** Pauses a queued, failed or waiting job. No worker claims it until `resumeJob`. */
export async function pauseJob(db: Db, id: string, now: SQL): Promise<void> {
  const row = await moved(
    db,
    sql`update ${jobs} set paused_from = state, state = 'paused', updated_at = ${now}
      where id = ${id} and state in ('queued', 'failed', 'waiting') returning id, kind, state, generation`,
  );
  if (!row) throw stateError(id, 'pause', 'it is not queued, failed or waiting');
}

/** Returns a paused job to the state in `paused_from`. Returns the wake of a job that became queued. */
export async function resumeJob(db: Db, id: string, now: SQL): Promise<Wake | null> {
  const row = await moved(
    db,
    sql`update ${jobs} set state = paused_from,
        run_at = case when paused_from = 'queued' then ${now} else run_at end,
        lease_owner = case when paused_from = 'waiting' then lease_owner else null end,
        lease_until = case when paused_from = 'waiting' then lease_until else null end,
        generation = case when paused_from in ('queued', 'failed') then generation + 1 else generation end,
        paused_from = null, updated_at = ${now}
      where id = ${id} and state = 'paused' and paused_from in ('queued', 'failed', 'waiting')
      returning id, kind, state, generation`,
  );
  if (!row) throw stateError(id, 'resume', 'it is not paused');
  return row.state === 'queued' ? wakeOf(row) : null;
}

/** Moves a dead job back to `queued` with `attempts = 0` and `lease_losses = 0`. Returns its wake. */
export async function replayJob(db: Db, id: string, now: SQL): Promise<Wake> {
  const row = await moved(
    db,
    sql`update ${jobs} set state = 'queued', attempts = 0, lease_losses = 0, last_error = null, run_at = ${now},
        generation = generation + 1, updated_at = ${now}
      where id = ${id} and state = 'dead' returning id, kind, state, generation`,
  );
  if (!row) throw stateError(id, 'replay', 'it is not dead');
  return wakeOf(row);
}

/** Throws `queue.pause.pattern` for a pattern that is not a job kind with `*` parts. */
function checkPattern(pattern: string): string {
  if (!PATTERN.test(pattern)) {
    throw new LaunchwrightError('queue.pause.pattern', `Kind pattern "${pattern}" is invalid. Use a job kind in which * matches any text, for example tenant.*.`, {
      context: { pattern },
    });
  }
  return pattern;
}

/** Pauses every kind that matches `pattern`. The claim skips them. A second pause of one pattern replaces the actor and reason. */
export async function pauseKind(db: Db, pattern: string, actorId: string, reason: string): Promise<void> {
  await db
    .insert(pauses)
    .values({ pattern: checkPattern(pattern), actorId, reason })
    .onConflictDoUpdate({ target: pauses.pattern, set: { actorId, reason } });
}

/** Removes the pause of `pattern`. Returns false when it was not paused. */
export async function resumeKind(db: Db, pattern: string): Promise<boolean> {
  const rows = await db.delete(pauses).where(sql`${pauses.pattern} = ${pattern}`).returning({ pattern: pauses.pattern });
  return rows.length > 0;
}

/** The kind pauses, oldest first. */
export async function kindPauses(db: Db): Promise<KindPause[]> {
  return db.select().from(pauses).orderBy(pauses.createdAt);
}
