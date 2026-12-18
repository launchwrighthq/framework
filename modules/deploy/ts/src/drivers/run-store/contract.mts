import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';
import type { LockHolder, RunRecord } from '../../services/run-record.mts';

/** The version of the run store interface. A breaking change bumps it. */
export const RUN_STORE_SPEC_VERSION = '1';

/** `shared`: a reader on another machine sees the same lock, records and step logs (`git`, `s3`). */
export const RUN_STORE_CAPABILITIES = ['shared'] as const;
export type RunStoreCapability = (typeof RUN_STORE_CAPABILITIES)[number];

/** Defaults of the config keys `deploy.runStore.heartbeatMs`, `flushMs`, `progressMs`, `lostMs` and `keepRuns`. */
export const RUN_HEARTBEAT_MS = 30_000;
export const RUN_FLUSH_MS = 10_000;
export const RUN_PROGRESS_MS = 2_000;
export const RUN_LOST_MS = 120_000;
export const KEEP_RUNS = 20;

/** One run per environment at a time. */
export interface RunLock {
  /** Throws `deploy.run.locked` for a held lock, `deploy.run.store` for a store it cannot reach. */
  acquire(environment: string, holder: LockHolder): Promise<void>;
  /** Drops the lock of `run`. A lock of another run stays. */
  release(environment: string, run: string): Promise<void>;
  /** Deletes a lock older than `olderThanMs` and returns its holder. Throws `deploy.run.lock-young`. */
  break(environment: string, olderThanMs: number, now: Date): Promise<LockHolder | null>;
}

/** The final records of the runs of each environment, oldest first. A rollback reads it. */
export interface RunLog {
  /** Throws `deploy.run.log` when the store refuses the record. */
  append(environment: string, record: RunRecord): Promise<void>;
  read(environment: string): Promise<RunRecord[]>;
}

/**
 * Where `lw deploy run --apply` keeps its lock, its live and final records and its step logs.
 * Environment, run and step names are lower case letters, digits, `.`, `_` and `-`; a store
 * refuses another name with `deploy.run.store-name`. `write`, `writeLog` and `prune` throw
 * `deploy.run.store` when the store refuses or cannot be reached. Calls for one run may overlap:
 * the store applies them in call order.
 */
export interface RunStore extends Driver {
  readonly lock: RunLock;
  readonly log: RunLog;
  /** Run keys that the store needs; a missing one stops the run with `deploy.run.keys`. */
  requires(): string[];
  /** Replaces the live record of `record.run`. The step logs of the run stay. */
  write(environment: string, record: RunRecord): Promise<void>;
  /** Replaces the stored log of one step of one run. */
  writeLog(environment: string, run: string, step: string, text: string): Promise<void>;
  /** Newest first by `startedAt`. The log record of a run replaces its live record. */
  runs(environment: string, limit: number): Promise<RunRecord[]>;
  stepLog(environment: string, run: string, step: string): Promise<string | null>;
  /** The environments that hold a live or a logged record, sorted. A lock alone does not count. */
  environments(): Promise<string[]>;
  /** Removes the live records and step logs past the newest `keep` runs. The log keeps every final record. */
  prune(environment: string, keep: number): Promise<string[]>;
}

const STORE_NAME = /^[a-z0-9][a-z0-9._-]*$/i;

/** Returns `value`, or throws `deploy.run.store-name` for a name that is not safe in a path or a ref. */
export function storeName(what: 'environment' | 'run' | 'step', value: string): string {
  if (STORE_NAME.test(value)) return value;
  throw new LaunchwrightError('deploy.run.store-name', `the ${what} name ${JSON.stringify(value)} holds a character that a run store refuses (allowed: letters, digits, ., _ and -)`, {
    context: { [what]: value },
  });
}

/** `deploy.run.locked`: another run holds the lock of the environment. */
export function lockedError(environment: string, held: LockHolder): LaunchwrightError {
  return new LaunchwrightError('deploy.run.locked', `environment ${environment} is locked by run ${held.run} on ${held.host} since ${held.startedAt}. Wait for it, or pass --break-lock when it is stale.`, {
    context: { environment, ...held },
  });
}

/** Throws `deploy.run.lock-young` when the lock of `held` is younger than `olderThanMs` at `now`. */
export function refuseYoungLock(environment: string, held: LockHolder, olderThanMs: number, now: Date): void {
  if (now.getTime() - Date.parse(held.startedAt) >= olderThanMs) return;
  throw new LaunchwrightError('deploy.run.lock-young', `the lock of ${environment} by run ${held.run} is younger than ${olderThanMs / 60_000} minutes`, { context: { environment, ...held } });
}

/** The record in `text`. Throws `deploy.run.record-read` that names `where` for text that is not a JSON object. */
export function parseRecord(text: string, where: string): RunRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('deploy.run.record-read', `${where} holds no JSON run record`, { cause, context: { where } });
  }
  if (typeof parsed !== 'object' || parsed === null || typeof (parsed as { run?: unknown }).run !== 'string') {
    throw new LaunchwrightError('deploy.run.record-read', `${where} holds no JSON run record`, { context: { where } });
  }
  return parsed as RunRecord;
}

export function storeError(store: string, reason: string, opts: { cause?: unknown; context?: Record<string, unknown> } = {}): LaunchwrightError {
  return new LaunchwrightError('deploy.run.store', `run store ${store}: ${reason}`, {
    ...(opts.cause === undefined ? {} : { cause: opts.cause }),
    context: { store, ...(opts.context ?? {}) },
  });
}
