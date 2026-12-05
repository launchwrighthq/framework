// The record of one `lw deploy run`, and the lock and log stores that hold runs per environment.
import { randomBytes } from 'node:crypto';
import type { StepState } from '../drivers/step/contract.mts';

/** One step of a run record. The step adds its own fields, such as `images`. */
export interface StepRecord {
  name: string;
  kind: string;
  state: StepState;
  ms: number;
  /** One line of the plan or apply. */
  summary?: string;
  /** The error code and message of a failed step, masked. */
  error?: string;
  [field: string]: unknown;
}

/** The record that a run prints last and appends to the log of its environment. */
export interface RunRecord {
  run: string;
  environment: string;
  /** The full sha of the deploy commit. */
  commit: string;
  /** `ci` in a CI job, else the host name. */
  host: string;
  result: 'ok' | 'failed';
  apply: boolean;
  startedAt: string;
  steps: StepRecord[];
  /** The release id per target that the run applied. */
  releases: Record<string, string>;
  /** Set when `--allow-unpushed` skipped the origin check. */
  allowUnpushed?: true;
  /** The run id that a rollback returned to. */
  rollback?: string;
}

/** Who holds the lock of an environment. */
export interface LockHolder {
  run: string;
  host: string;
  commit: string;
  /** ISO time. */
  startedAt: string;
}

/** One run per environment at a time. */
export interface RunLock {
  /** Takes the lock. Throws `deploy.run.locked` that names the holder and its start time. */
  acquire(environment: string, holder: LockHolder): Promise<void>;
  /** Drops the lock of `run`. A lock of another run stays. */
  release(environment: string, run: string): Promise<void>;
  /**
   * Deletes a lock that is older than `olderThanMs` at `now`, and returns its holder, or null when
   * no lock exists. Throws `deploy.run.lock-young` for a younger lock.
   */
  break(environment: string, olderThanMs: number, now: Date): Promise<LockHolder | null>;
}

/** The records of the runs of each environment, oldest first. */
export interface RunLog {
  append(environment: string, record: RunRecord): Promise<void>;
  read(environment: string): Promise<RunRecord[]>;
}

/** The lock and the log of `lw deploy run --apply`. */
export interface RunStore {
  lock: RunLock;
  log: RunLog;
}

/** The default `--break-lock` age: 2 hours (config `deploy.lockTimeoutMs`). */
export const LOCK_TIMEOUT_MS = 2 * 60 * 60 * 1000;

/** A run id: `r-<yyyymmdd>-<hhmm>-<4 hex>`, in UTC. */
export function runId(now: Date, hex: string = randomBytes(2).toString('hex')): string {
  const iso = now.toISOString();
  return `r-${iso.slice(0, 10).replaceAll('-', '')}-${iso.slice(11, 16).replace(':', '')}-${hex}`;
}

/**
 * The run that a rollback returns to: `to`, else the newest `ok` apply before the newest record
 * that released something. A run that released nothing changed no target, so it does not count
 * as the current state. Only a record with releases counts. Returns undefined when none fits.
 */
export function rollbackRun(records: readonly RunRecord[], to?: string): RunRecord | undefined {
  const released = (r: RunRecord): boolean => Object.keys(r.releases).length > 0;
  const usable = (r: RunRecord): boolean => r.apply && r.result === 'ok' && released(r);
  if (to !== undefined) return records.find((r) => r.run === to && usable(r));
  const current = records.findLastIndex(released);
  return current < 0 ? undefined : records.slice(0, current).findLast(usable);
}
