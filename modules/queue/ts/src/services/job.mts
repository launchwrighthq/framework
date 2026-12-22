// Job definitions, the job registry and the retry rules of contracts/jobs/states.json.
import { type Container, LaunchwrightError, type Logger, z } from '@launchwrighthq/kernel';
import { DEFAULT_LEASE_LOSS, isJobKind, type JobNeed, type LeaseLossMode, type LeaseLossPolicy } from '../drivers/queue/contract.mts';
import type { EffectOptions } from './effects.mts';
import type { WaitFor } from './wait.mts';

/** What a handler gets besides its payload. */
export interface JobContext {
  readonly id: string;
  readonly kind: string;
  /** The number of claims so far, this one included. */
  readonly attempts: number;
  readonly maxAttempts: number;
  /**
   * The tenant of the job. Null for a system job. A tenant job runs with it as the ambient tenant
   * and as `TENANT_SCOPE` in the container scope. A system job runs in an empty tenant frame.
   */
  readonly tenantId: string | null;
  /** The error of the last failed attempt, or null. */
  readonly lastError: string | null;
  /** Aborts when the worker loses the lease (the job was cancelled or another worker took it) or stops. */
  readonly signal: AbortSignal;
  /** A container scope for this run. The worker disposes it after the handler returns. */
  readonly container: Container;
  readonly log: Logger;
  /** True after the heartbeat saw an operator's cancel request. The job ends `cancelled`. */
  readonly cancelRequested: boolean;
  /** Throws `queue.lease.lost` after a lost lease, and `queue.job.cancelled` after a cancel request. */
  check(): void;
  /**
   * Runs `call(key)` at most once for the pair (`name`, `key`) and returns its JSON result.
   * A confirmed effect returns its saved result with no call. An unclear call makes
   * the job wait for reconcile. Throws `queue.effect.ledger` on a driver with no ledger.
   */
  effect<T>(name: string, key: string, call: (key: string) => Promise<T>, options?: EffectOptions): Promise<T>;
  /** The `WaitFor` to throw: wait for `event`, at most `timeoutMs` when given. */
  waitFor(event: string, timeoutMs?: number): WaitFor;
}

/** A job kind: its payload schema, retry rules and handler. */
export interface JobDef<P> {
  /** Dotted snake case with at least two parts, for example `mail.send`. */
  kind: string;
  schema: z.ZodType<P>;
  /** Default 5 (contracts/jobs/table.json). */
  maxAttempts?: number;
  /** The retry delay: `min(maxMs, baseMs * 2^(attempts - 1)) * random(0.5, 1.0)`. Default 5 s and 1 h. */
  backoff?: { baseMs: number; maxMs: number };
  /** Driver capabilities the job needs. Boot fails when the queue driver lacks one. */
  needs?: JobNeed[];
  /** What the sweeper does after a lease loss: `retry` (default), `hold` or `fail`. */
  onLeaseLoss?: LeaseLossMode;
  /** The job goes to `dead` at this many lease losses. Default 3. */
  maxLeaseLosses?: number;
  /** The return value is the job result: a JSON value of at most 64 KB, or nothing. */
  handle(p: P, ctx: JobContext): Promise<unknown>;
}

/** The lease loss policy of each kind, for `sweep`. */
export function leasePolicies(defs: Iterable<AnyJobDef>): Map<string, LeaseLossPolicy> {
  const out = new Map<string, LeaseLossPolicy>();
  for (const d of defs) out.set(d.kind, { mode: d.onLeaseLoss ?? DEFAULT_LEASE_LOSS.mode, maxLosses: d.maxLeaseLosses ?? DEFAULT_LEASE_LOSS.maxLosses });
  return out;
}

/** Any job definition, whatever its payload. */
export type AnyJobDef = JobDef<any>;

/**
 * An error that a handler throws when a retry cannot help. The job goes to `dead` at once.
 * A payload that fails its schema is treated the same way.
 */
export class PermanentJobError extends LaunchwrightError {
  constructor(message: string, opts?: { cause?: unknown; context?: Record<string, unknown> }) {
    super('queue.job.permanent', message, opts);
  }
}

/** True for an error that must not be retried. */
export function isPermanent(err: unknown): boolean {
  return err instanceof PermanentJobError || (err instanceof LaunchwrightError && err.code === 'queue.payload.invalid');
}

/** The default retry rules of contracts/jobs/states.json. */
export const DEFAULT_BACKOFF = { baseMs: 5_000, maxMs: 3_600_000 };
export const DEFAULT_MAX_ATTEMPTS = 5;

/** The retry delay after attempt `attempts`: exponential from `baseMs`, capped at `maxMs`, times random(0.5, 1.0). */
export function backoffMs(attempts: number, backoff: { baseMs: number; maxMs: number } = DEFAULT_BACKOFF, random: () => number = Math.random): number {
  const exp = Math.min(backoff.maxMs, backoff.baseMs * 2 ** Math.max(0, attempts - 1));
  return Math.round(exp * (0.5 + 0.5 * random()));
}

/**
 * The wait after failed attempt `attempt` (1 is the first) from a list of steps. After the end of
 * the list, the last step repeats: the caller stops at its own `maxAttempts`.
 */
export function stepBackoffMs(attempt: number, steps: readonly number[]): number {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new LaunchwrightError('queue.backoff.attempt', `A backoff attempt is an integer of 1 or more, not ${attempt}.`, { context: { attempt } });
  }
  const last = steps.length - 1;
  if (last < 0) throw new LaunchwrightError('queue.backoff.steps', 'A backoff list needs one step or more.');
  return steps[Math.min(attempt - 1, last)] as number;
}

const registry = new Map<string, AnyJobDef>();

/** Checks a definition and adds it to the process registry, so a worker finds its handler by kind. */
export function registerJob(def: AnyJobDef): void {
  if (!isJobKind(def.kind)) {
    throw new LaunchwrightError('queue.job.kind', `Job kind "${def.kind}" is invalid. Use dotted snake case with at least two parts, for example mail.send.`, {
      context: { kind: def.kind },
    });
  }
  const known = registry.get(def.kind);
  if (known && known !== def) {
    throw new LaunchwrightError('queue.job.duplicate', `Two job definitions use kind "${def.kind}". Give each job its own kind.`, { context: { kind: def.kind } });
  }
  if (def.maxAttempts !== undefined && (!Number.isInteger(def.maxAttempts) || def.maxAttempts < 1)) {
    throw new LaunchwrightError('queue.job.invalid', `maxAttempts of job "${def.kind}" must be an integer of 1 or more.`, { context: { kind: def.kind } });
  }
  if (def.maxLeaseLosses !== undefined && (!Number.isInteger(def.maxLeaseLosses) || def.maxLeaseLosses < 1)) {
    throw new LaunchwrightError('queue.job.invalid', `maxLeaseLosses of job "${def.kind}" must be an integer of 1 or more.`, { context: { kind: def.kind } });
  }
  if (def.onLeaseLoss !== undefined && !['retry', 'hold', 'fail'].includes(def.onLeaseLoss)) {
    throw new LaunchwrightError('queue.job.invalid', `onLeaseLoss of job "${def.kind}" must be retry, hold or fail.`, { context: { kind: def.kind } });
  }
  registry.set(def.kind, def);
}

/** Defines a job and registers it by kind. */
export function job<P>(def: JobDef<P>): JobDef<P> {
  registerJob(def);
  return def;
}

/** The registered job definitions. */
export function registeredJobs(): AnyJobDef[] {
  return [...registry.values()];
}

/** The registered job of `kind`, or undefined. */
export function jobOf(kind: string): AnyJobDef | undefined {
  return registry.get(kind);
}

/** Validates a payload against the schema of its job. Throws `queue.payload.invalid`. */
export function parsePayload<P>(def: JobDef<P>, payload: unknown): P {
  const parsed = def.schema.safeParse(payload);
  if (parsed.success) return parsed.data;
  // A job without input (z.void()) is stored as {}.
  if (isEmptyObject(payload)) {
    const none = def.schema.safeParse(undefined);
    if (none.success) return none.data;
  }
  throw new LaunchwrightError('queue.payload.invalid', `The payload of job "${def.kind}" fails its schema: ${parsed.error.message}`, {
    cause: parsed.error,
    context: { kind: def.kind },
  });
}

function isEmptyObject(v: unknown): boolean {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0;
}
