// The operator actions of the queue page: cancel, pause, resume, replay and release
// of a job, and the decision on an uncertain effect. Each action locks its row, changes
// it as contracts/jobs/states.json says and writes its audit row in one transaction. After the
// commit, the jobs that became claimable get a wake message through `QueueActor.wake`. Cancel runs
// `cancelJob` of the `queue` module, so a cancelled job resumes its notify event as the driver does.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import { effectsTable, jobsTable, type QueueScope, rowsOf, visible } from './queue-read.mts';
import { actionApplies, heldEvent, type JobAction, type QueueJobState, settledEvent } from './queue-rules.mts';
import type { EffectDecisionView, QueueActionView } from './queue-wire.mts';

/** A job that became claimable, with the generation that its wake message carries. */
export interface WokenJob {
  id: string;
  generation: number;
}

/** Sends the wake messages of the queue transport. Without it, the claim poll finds the jobs. */
export type QueueWake = (jobs: readonly WokenJob[]) => Promise<void>;

export interface QueueActor {
  db: Db;
  audit: AuditLog;
  actor: Actor;
  scope: QueueScope;
  ip?: string | undefined;
  wake?: QueueWake | undefined;
  /** The largest saved result of a confirmed effect, in bytes of JSON (config `console.queue.resultMaxBytes`). */
  resultMaxBytes: number;
}

interface Locked {
  state: QueueJobState;
  kind: string;
  leaseOwner: string | null;
}

interface Changed {
  state: QueueJobState;
  woken: WokenJob[];
}

type Row = Record<string, unknown>;

const woken = (rows: Row[]): WokenJob[] => rows.map((r) => ({ id: String(r.id), generation: Number(r.generation) }));

async function lockJob(tx: Db, scope: QueueScope, id: string): Promise<Locked> {
  const [row] = rowsOf(await tx.execute(sql`select j.state, j.kind, j.lease_owner from ${jobsTable(tx)} j where j.id = ${id} and ${visible(scope)} for update`));
  if (row === undefined) throw new LaunchwrightError('console.queue.job.not-found', `Job ${id} does not exist, or this operator cannot see it.`, { context: { id } });
  return { state: row.state as QueueJobState, kind: String(row.kind), leaseOwner: row.lease_owner === null ? null : String(row.lease_owner) };
}

/** Resume returns the job to `paused_from`. A move to `queued` or `failed` makes it claimable, so its generation grows. */
async function resume(tx: Db, id: string): Promise<Changed> {
  const to = sql`coalesce(paused_from, 'queued')`;
  const [row] = rowsOf(
    await tx.execute(sql`update ${jobsTable(tx)} set state = ${to}, paused_from = null,
      run_at = case when ${to} = 'queued' then now() else run_at end,
      lease_owner = case when ${to} = 'queued' then null else lease_owner end,
      lease_until = case when ${to} = 'queued' then null else lease_until end,
      generation = case when ${to} in ('queued', 'failed') then generation + 1 else generation end,
      updated_at = now() where id = ${id} returning id, state, generation`),
  );
  const state = row?.state as QueueJobState;
  return { state, woken: state === 'waiting' || row === undefined ? [] : woken([row]) };
}

/** Moves a job to `queued` as replay (from `dead`) or release (a held `waiting` job) sets it. */
async function requeue(tx: Db, action: 'replay' | 'release', id: string): Promise<Changed> {
  const reset = action === 'replay' ? sql`attempts = 0, lease_losses = 0, last_error = null,` : sql``;
  const rows = rowsOf(
    await tx.execute(sql`update ${jobsTable(tx)} set state = 'queued', ${reset} run_at = now(), lease_owner = null, lease_until = null,
      generation = generation + 1, updated_at = now() where id = ${id} returning id, generation`),
  );
  return { state: 'queued', woken: woken(rows) };
}

const QUEUE_PACKAGE = '@launchwrighthq/queue';

/** The part of the `queue` module that the cancel action calls. A project without the peer type-checks console with this. */
interface QueuePackage {
  cancelJob(db: Db, id: string, now: SQL): Promise<{ outcome: 'cancelled' | 'requested'; wakes: readonly WokenJob[] }>;
}

/**
 * Cancels through the `queue` module. `queue` is an optional peer, so it loads only here, in a
 * project that has it. `woken` holds the jobs that the notify event of a cancelled job resumed. A
 * running job keeps its event until its worker ends it.
 */
async function cancel(tx: Db, id: string): Promise<Changed> {
  const queue = await optionalPeer<QueuePackage>(QUEUE_PACKAGE, () => import(/* @vite-ignore */ QUEUE_PACKAGE) as Promise<QueuePackage>);
  if (queue === undefined) {
    throw new LaunchwrightError('console.queue.peer', `The cancel action needs the package ${QUEUE_PACKAGE}. Install the queue module.`, { context: { package: QUEUE_PACKAGE } });
  }
  const { outcome, wakes } = await queue.cancelJob(tx, id, sql`now()`);
  return { state: outcome === 'requested' ? 'running' : 'cancelled', woken: wakes.map((w) => ({ id: w.id, generation: w.generation })) };
}

/** The update of each action, for a job that `actionApplies` allows. */
async function change(tx: Db, action: JobAction, id: string): Promise<Changed> {
  if (action === 'cancel') return cancel(tx, id);
  if (action === 'pause') {
    await tx.execute(sql`update ${jobsTable(tx)} set state = 'paused', paused_from = state, updated_at = now() where id = ${id}`);
    return { state: 'paused', woken: [] };
  }
  if (action === 'resume') return resume(tx, id);
  return requeue(tx, action, id);
}

/** Sends the wake messages after the commit. A failure leaves the change saved: the claim poll still finds the jobs. */
async function sendWake(op: QueueActor, jobs: readonly WokenJob[]): Promise<void> {
  if (op.wake === undefined || jobs.length === 0) return;
  try {
    await op.wake(jobs);
  } catch (err) {
    throw new LaunchwrightError('console.queue.wake', 'The change is saved, but the wake message failed. A worker claims the job at its next poll.', {
      cause: err,
      context: { jobs: jobs.map((j) => j.id) },
    });
  }
}

/** Runs one job action and writes the audit row `queue.job.<action>`. Throws `queue.job.state` for a state the action does not take. */
export async function runJobAction(op: QueueActor, action: JobAction, id: string, reason?: string): Promise<QueueActionView> {
  const done = await op.db.transaction(async (tx) => {
    const job = await lockJob(tx, op.scope, id);
    if (!actionApplies(action, { id, state: job.state, leaseOwner: job.leaseOwner })) {
      const held = action === 'release' && job.state === 'waiting' ? `, and it waits on ${job.leaseOwner ?? 'nothing'}, not ${heldEvent(id)}` : '';
      throw new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id}: it is ${job.state}${held}.`, { context: { id, action, state: job.state } });
    }
    const changed = await change(tx, action, id);
    const view: QueueActionView = { id, state: changed.state, cancelRequested: action === 'cancel' && job.state === 'running' };
    await op.audit.record(
      {
        actor: op.actor,
        action: `queue.job.${action}`,
        entity: 'queue.job',
        entityId: id,
        before: { state: job.state },
        after: { state: changed.state, cancelRequested: view.cancelRequested },
        tenantId: op.actor.tenantId,
        meta: { kind: job.kind },
        reason: reason ?? null,
        ...(op.ip !== undefined ? { ip: op.ip } : {}),
      },
      { db: tx },
    );
    return { view, woken: changed.woken };
  });
  await sendWake(op, done.woken);
  return done.view;
}

export interface EffectDecision {
  id: string;
  decision: 'confirmed' | 'failed';
  reason: string;
  /** The saved result of a confirmed effect. Absent: the effect keeps the result it has. */
  result?: unknown;
}

function resultJson(result: unknown, limit: number): string | null {
  if (result === undefined) return null;
  const json = JSON.stringify(result);
  if (new TextEncoder().encode(json).length > limit) {
    throw new LaunchwrightError('console.queue.result.size', `The result is larger than ${limit} bytes of JSON.`, { context: { limit } });
  }
  return json;
}

/**
 * Resumes the jobs that wait on `effect.settled:<id>`: a waiting job goes to `queued` with a new
 * generation. A paused job that waited keeps `paused`, and its resume then gives `queued`.
 */
async function wakeWaiters(tx: Db, effectId: string): Promise<{ resumed: string[]; woken: WokenJob[] }> {
  const event = settledEvent(effectId);
  const jobs = jobsTable(tx);
  const queued = rowsOf(
    await tx.execute(sql`update ${jobs} set state = 'queued', run_at = now(), lease_owner = null, lease_until = null, generation = generation + 1,
      updated_at = now() where state = 'waiting' and lease_owner = ${event} returning id, generation`),
  );
  const paused = rowsOf(
    await tx.execute(sql`update ${jobs} set paused_from = 'queued', run_at = now(), lease_owner = null, lease_until = null, updated_at = now()
      where state = 'paused' and paused_from = 'waiting' and lease_owner = ${event} returning id`),
  );
  return { resumed: [...queued, ...paused].map((r) => String(r.id)), woken: woken(queued) };
}

async function lockEffect(tx: Db, scope: QueueScope, id: string): Promise<Row> {
  const [row] = rowsOf(
    await tx.execute(sql`select e.state, e.name, e.job_id from ${effectsTable(tx)} e left join ${jobsTable(tx)} j on j.id = e.job_id
      where e.id = ${id} and ${visible(scope)} for update of e`),
  );
  if (row === undefined) throw new LaunchwrightError('console.queue.effect.not-found', `Effect ${id} does not exist, or this operator cannot see it.`, { context: { id } });
  if (row.state !== 'uncertain') {
    throw new LaunchwrightError('queue.effect.state', `Cannot decide effect ${id}: it is ${String(row.state)}, not uncertain.`, { context: { id, state: row.state } });
  }
  return row;
}

/**
 * The operator decision on an `uncertain` effect: `confirmed` or `failed`. The jobs that wait on
 * `effect.settled:<id>` go back to `queued`. Writes the audit row `queue.effect.decide` with the
 * reason. Throws `queue.effect.state` when the effect is not `uncertain`.
 */
export async function decideEffect(op: QueueActor, d: EffectDecision): Promise<EffectDecisionView> {
  const json = d.decision === 'confirmed' ? resultJson(d.result, op.resultMaxBytes) : null;
  const done = await op.db.transaction(async (tx) => {
    const row = await lockEffect(tx, op.scope, d.id);
    await tx.execute(sql`update ${effectsTable(tx)} set state = ${d.decision}, result = coalesce(${json}::jsonb, result), settled_at = now() where id = ${d.id}`);
    const { resumed, woken: wakes } = await wakeWaiters(tx, d.id);
    await op.audit.record(
      {
        actor: op.actor,
        action: 'queue.effect.decide',
        entity: 'queue.effect',
        entityId: d.id,
        before: { state: 'uncertain' },
        after: { state: d.decision },
        tenantId: op.actor.tenantId,
        meta: { name: row.name, jobId: row.job_id, resumed },
        reason: d.reason,
        ...(op.ip !== undefined ? { ip: op.ip } : {}),
      },
      { db: tx },
    );
    return { view: { id: d.id, state: d.decision, resumed }, woken: wakes };
  });
  await sendWake(op, done.woken);
  return done.view;
}
