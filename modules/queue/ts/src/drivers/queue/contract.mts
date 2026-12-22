import type { Db } from '@launchwrighthq/db';
import { type Clock, type Driver, LaunchwrightError, type TraceCarrier, traceCarrier } from '@launchwrighthq/kernel';
import type { EffectStore } from '../../services/effect-store.mts';

/** The version of the QueueDriver interface. A breaking change bumps it. */
export const QUEUE_SPEC_VERSION = '1';

/**
 * Capabilities of a queue driver.
 * - `delay`: a job can wait until `runAt`. `maxDelayMs` gives the longest wait when the driver has one.
 * - `priority`: a higher `priority` runs first.
 * - `deadLetter`: a dead job stays in a dead-letter set that `deadLetters()` lists.
 * - `exactlyOnceWindow`: the broker drops a second message with the same dedupe key in a time window (SQS FIFO).
 * - `dedupe`: an enqueue with the `dedupeKey` of a live job of the same kind and tenant returns that job (contracts/jobs/states.json).
 * - `transactional`: `enqueue` takes a `tx`, so the job row commits with the caller's state change.
 * - `notify`: `enqueue` takes a `notify` event, which the end of the job resumes in the transaction of the end.
 */
export type QueueCapability = 'delay' | 'priority' | 'deadLetter' | 'exactlyOnceWindow' | 'dedupe' | 'transactional' | 'notify';

/** The capabilities that a job definition can name in `needs`. */
export type JobNeed = Exclude<QueueCapability, 'transactional' | 'notify'>;

/** The job states of contracts/jobs/states.json. */
export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'dead' | 'cancelled' | 'waiting' | 'paused';

/** What the sweeper does with a job whose lease ended. */
export type LeaseLossMode = 'retry' | 'hold' | 'fail';

/** The lease loss rule of one job kind. The job goes to `dead` when `lease_losses` reaches `maxLosses`. */
export interface LeaseLossPolicy {
  mode: LeaseLossMode;
  maxLosses: number;
}

/** The default of contracts/jobs/states.json `x-rules.leaseLoss`. */
export const DEFAULT_LEASE_LOSS: LeaseLossPolicy = { mode: 'retry', maxLosses: 3 };

/**
 * A job whose lease the sweep ended, after the change: `state` is the new state, and
 * `owner` is the worker that held the lease.
 */
export interface LostLease {
  id: string;
  kind: string;
  payload: unknown;
  tenantId: string | null;
  state: JobState;
  leaseLosses: number;
  owner: string | null;
}

/** Called by the sweep once per lost lease, after the change commits. */
export type LeaseLostHook = (job: LostLease) => void | Promise<void>;

/** A job that became claimable. The wake message of its lane carries `{ id, generation, kind }`. */
export interface Wake {
  kind: string;
  id: string;
  generation: number;
  /** The job payload, when the writer has it. A lane with a payload rule reads it. */
  payload?: unknown;
}

/** The most bytes of the JSON result of a handler (contracts/jobs/states.json `x-rules.result`). */
export const MAX_RESULT_BYTES = 64 * 1024;

export interface EnqueueInput {
  /** The job kind, for example `mail.send`. */
  kind: string;
  /** The job input as JSON. It never holds a secret value. */
  payload: unknown;
  /** The earliest time a worker can claim the job. Needs `delay` when it is in the future. */
  runAt?: Date | undefined;
  /** A higher number runs first. Needs `priority` when it is not 0. Range -32768 to 32767. */
  priority?: number | undefined;
  /** At most one live job per kind, tenant and key. Needs `dedupe` or `exactlyOnceWindow`. The driver stores `jobDedupeKey(tenantId, dedupeKey)`. */
  dedupeKey?: string | undefined;
  /** The tenant of the job. Null for a system job. */
  tenantId: string | null;
  /** When a failed attempt makes attempts equal to this number, the job goes to dead. Default 5. */
  maxAttempts?: number | undefined;
  /** The caller's transaction. Only a driver with `transactional` takes it. */
  tx?: Db | undefined;
  /**
   * A wait event that the job resumes when it moves to `succeeded`, `dead` or `cancelled`, in the
   * transaction of the move. Needs `notify`. A dedupe hit keeps the `notify` of the live job.
   */
  notify?: string | undefined;
  /** The trace that the worker continues. Default: the current trace of the kernel (`traceCarrier()`). */
  trace?: TraceCarrier | null | undefined;
}

/** A job that a worker holds the lease of. */
export interface ClaimedJob {
  id: string;
  kind: string;
  payload: unknown;
  tenantId: string | null;
  priority: number;
  runAt: Date;
  /** The number of claims so far, this claim included. */
  attempts: number;
  maxAttempts: number;
  /** The error of the last failed attempt, or null. */
  lastError: string | null;
  /** The stored key, `jobDedupeKey(tenantId, key)`. */
  dedupeKey: string | null;
  /** The lease losses so far. A driver without the column leaves it out. */
  leaseLosses?: number;
  /** Grows by 1 each time the job becomes claimable. A driver without the column leaves it out. */
  generation?: number;
  /** The trace of the producer, which the worker continues. Null or absent: the run starts a new trace. */
  trace?: TraceCarrier | null;
}

/** The trace of a new job: the one of the input, else the current trace of the kernel. */
export function enqueueTrace(j: Pick<EnqueueInput, 'trace'>): TraceCarrier | null {
  return j.trace !== undefined ? j.trace : traceCarrier();
}

/**
 * The dedupe key that a driver stores for `key`: `tenant:<tenant id>:<key>` for the job of a tenant,
 * so two tenants never share a job, and `key` for a system job. Each driver calls it in `enqueue`.
 * Python `job_dedupe_key` gives the same text.
 */
export function jobDedupeKey(tenantId: string | null, key: string): string {
  return tenantId === null ? key : `tenant:${tenantId.toLowerCase()}:${key}`;
}

/** A job in the dead-letter set. */
export interface DeadJob {
  id: string;
  kind: string;
  payload: unknown;
  tenantId: string | null;
  attempts: number;
  lastError: string | null;
}

/** The queue gauges of one job kind (the `queue.*` series of the monitoring catalogue). */
export interface KindStats {
  kind: string;
  /** Ready jobs: `queued` or `failed` with `run_at` at or before now. */
  depth: number;
  /** Seconds since the `run_at` of the oldest ready job. 0 without a ready job. */
  oldestAgeSeconds: number;
  /** Jobs in `dead`. */
  dead: number;
}

/**
 * A queue driver. The job states and transitions are those of contracts/jobs/states.json.
 *
 * - `claim` takes up to `limit` due jobs of `kinds` (every kind when `kinds` is empty), moves them to
 *   `running` with a lease of `leaseMs`, and adds 1 to `attempts`. A job that another worker holds is skipped.
 * - `complete` moves a running job to `succeeded`.
 * - `fail` with `retryAt` moves a running job to `failed` with `run_at = retryAt` while
 *   `attempts < maxAttempts`. Without `retryAt`, or with no attempt left, it moves the job to `dead`.
 *   Both set `last_error`.
 * - `heartbeat` moves the end of the lease to now plus `leaseMs`. It returns true when an operator
 *   asked to cancel the job, for a driver with the column `cancel_requested_at`.
 * - `complete`, `fail` and `heartbeat` throw `LaunchwrightError('queue.job.state')` when the job is not
 *   running under this lease (it was cancelled, or its lease ended and another worker took it).
 *   With `owner`, the lease must belong to that worker.
 */
export interface QueueDriver extends Driver {
  /** The longest delay that `runAt` can give, for a driver with a limit (SQS: 15 minutes). */
  readonly maxDelayMs?: number | undefined;
  /** The clock that the lease, delay and retry times of the driver come from. The contract suite advances a fake clock here. */
  readonly clock?: Clock | undefined;
  /** The effect ledger of the driver. With none, `ctx.effect` throws `queue.effect.ledger`. */
  readonly effects?: EffectStore | undefined;
  /** Adds a job and returns its id. */
  enqueue(j: EnqueueInput): Promise<string>;
  /**
   * Adds many jobs with one multi-row insert, in `tx` when given, and gives their ids in order. A
   * dedupe hit gives the id of the live job. A driver without it gets one `enqueue` per job.
   */
  enqueueMany?(jobs: readonly EnqueueInput[], tx?: Db): Promise<string[]>;
  claim(kinds: string[], owner: string, leaseMs: number, limit: number): Promise<ClaimedJob[]>;
  /** `result` is the JSON text of the handler result (`resultJson`). A driver with no `result` column drops it. */
  complete(id: string, owner?: string, result?: string | null): Promise<void>;
  fail(id: string, error: string, retryAt?: Date, owner?: string): Promise<void>;
  heartbeat(id: string, leaseMs: number, owner?: string): Promise<boolean | void>;
  /**
   * Ends the expired leases. A driver with lease losses follows `policies` by kind.
   * With `policies`, it ends only the leases of the kinds that the map holds, because another app or
   * runtime registers the other kinds with their own policy. Without it, every lease ends by the
   * default policy. Another driver moves the job to `failed`, or to `dead` with no attempt left.
   * A driver with lease losses calls `onLeaseLost` once per lost lease. Returns the count.
   */
  sweep?(policies?: ReadonlyMap<string, LeaseLossPolicy>, onLeaseLost?: LeaseLostHook): Promise<number>;
  /**
   * Moves a running job to `waiting` on `event` until `until` (null: no end) and gives the attempt
   * back. A resume that came first queues the job at once. Throws `queue.job.state` like `complete`.
   */
  suspend?(id: string, event: string, until: Date | null, owner?: string): Promise<void>;
  /** Queues the jobs that wait for `event`. With none, keeps the event for the next `suspend`. Returns the count. */
  resume?(event: string): Promise<number>;
  /** Moves a running job whose cancel request the worker saw to `cancelled`. */
  stopCancelled?(id: string, owner?: string): Promise<void>;
  /**
   * Waits at most `timeoutMs` for one wake message of `lanes` (every lane when empty), claims its job
   * and commits, then acknowledges the message. Null for no message, a stale one or a poison one.
   * A wake of a kind outside `kinds` goes back to its lane as a new message, and the wait goes on.
   */
  takeWake?(lanes: readonly string[], kinds: string[], owner: string, leaseMs: number, timeoutMs: number): Promise<ClaimedJob | null>;
  /** Lists the dead-letter set, oldest first. A driver with `deadLetter` has it. */
  deadLetters?(limit: number): Promise<DeadJob[]>;
  /** Waits until a new job may be due, or until `timeoutMs` passes. Without it, the worker sleeps. */
  wait?(kinds: string[], timeoutMs: number): Promise<void>;
  /** The gauges per kind that has a ready or a dead job. The queue metrics read it. */
  stats?(): Promise<KindStats[]>;
  /** Deletes terminal jobs that changed before `before`. Returns the count. */
  prune?(before: Date, chunk?: number): Promise<number>;
  /** Releases connections. */
  close?(): Promise<void>;
}

const KIND = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/** True for a job kind that matches contracts/jobs/table.json: dotted snake case, at least two parts. */
export function isJobKind(kind: string): boolean {
  return KIND.test(kind);
}

/** Throws `queue.wait.event` for an empty event or one longer than 200 characters. */
export function checkEvent(event: string): string {
  if (event.length === 0 || event.length > 200) {
    throw new LaunchwrightError('queue.wait.event', 'A resume event must be 1 to 200 characters.', { context: { length: event.length } });
  }
  return event;
}

/**
 * The JSON text of a handler result, or null for no result. Throws `queue.job.result` for no JSON
 * value or more than `maxBytes` (config `queue.resultMaxBytes`).
 */
export function resultJson(id: string, result: unknown, maxBytes: number = MAX_RESULT_BYTES): string | null {
  if (result === undefined || result === null) return null;
  let text: string | undefined;
  try {
    text = JSON.stringify(result);
  } catch (cause) {
    throw new LaunchwrightError('queue.job.result', `The result of job ${id} is not a JSON value.`, { cause, context: { id } });
  }
  if (text === undefined) throw new LaunchwrightError('queue.job.result', `The result of job ${id} is not a JSON value.`, { context: { id } });
  if (Buffer.byteLength(text) > maxBytes) {
    throw new LaunchwrightError('queue.job.result', `The result of job ${id} is larger than ${maxBytes} bytes.`, { context: { id } });
  }
  return text;
}

/** The text of an error for `last_error`: the class and the message, at most 2000 characters. */
export function errorText(err: unknown): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return text.length > 2000 ? `${text.slice(0, 1997)}...` : text;
}
