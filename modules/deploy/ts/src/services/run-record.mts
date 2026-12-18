// The record of one `lw deploy run`, its verdict for a reader, and the order of the runs of a store.
import { randomBytes } from 'node:crypto';
import type { StepState } from '../drivers/step/contract.mts';

export type { RunLock, RunLog, RunStore } from '../drivers/run-store/contract.mts';

/** The latest milestone of a step: its first 200 characters, masked, and its ISO time. */
export interface StepProgress {
  text: string;
  at: string;
}

/** One step of a run record. The step adds its own fields, such as `images`. */
export interface StepRecord {
  name: string;
  kind: string;
  state: StepState;
  ms: number;
  /** The plain name of the step. A record of an older run has none. */
  title?: string;
  /** The latest milestone of the step. A step that reported none has none. */
  progress?: StepProgress;
  /** The `done` text of the entry, kept when the step ended `changed` and the entry sets one. */
  done?: string;
  /** One line of the plan or apply. */
  summary?: string;
  /** The error code and message of a failed step, masked. */
  error?: string;
  [field: string]: unknown;
}

/** The CI run of a record: the GitHub Actions run that ran `lw deploy run`. */
export interface RunCi {
  provider: 'github';
  /** `GITHUB_RUN_ID`. */
  runId: string;
  /** The page of the run: `<GITHUB_SERVER_URL>/<GITHUB_REPOSITORY>/actions/runs/<GITHUB_RUN_ID>`. */
  url: string;
}

/**
 * The record of a run. An apply run writes it live with `result` `running`, then appends the
 * final record with `ok` or `failed` to the log of its environment. Only a live record holds the
 * step states `queued` and `running`.
 */
export interface RunRecord {
  run: string;
  environment: string;
  /** The full sha of the deploy commit. */
  commit: string;
  /** `ci` in a CI job, else the host name. */
  host: string;
  result: 'running' | 'ok' | 'failed';
  apply: boolean;
  /** ISO time. */
  startedAt: string;
  /** ISO time of the last live write. A reader calls a running record with an old one lost. */
  heartbeatAt?: string;
  /** ISO time of the end of the run. */
  finishedAt?: string;
  /** Set when the run ran in a CI job with a run id. */
  ci?: RunCi;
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

/** What a reader says of a record: `lost` is a running record whose heartbeat is older than the limit. */
export type RunVerdict = 'running' | 'ok' | 'failed' | 'lost';

/**
 * The verdict of `record` at `now`. A running record without `heartbeatAt` counts from
 * `startedAt`, and one without a readable time is lost.
 */
export function runVerdict(record: RunRecord, now: Date, lostMs: number): RunVerdict {
  if (record.result !== 'running') return record.result;
  const age = now.getTime() - Date.parse(record.heartbeatAt ?? record.startedAt);
  return age <= lostMs ? 'running' : 'lost';
}

/** The latest milestone of a step entry, or undefined when the entry holds none that reads. */
export function progressOf(step: StepRecord): StepProgress | undefined {
  const p = step.progress as Partial<StepProgress> | undefined;
  return typeof p?.text === 'string' && typeof p.at === 'string' ? { text: p.text, at: p.at } : undefined;
}

/** The step that a live record is at: the `running` step, else the first `queued` one. */
export function currentStep(record: RunRecord): StepRecord | undefined {
  return record.steps.find((s) => s.state === 'running') ?? record.steps.find((s) => s.state === 'queued');
}

/**
 * The newest `limit` runs, newest first by `startedAt`, then by run id. A logged record replaces
 * the live record of its run, because the log holds the final record.
 */
export function newestRuns(live: readonly RunRecord[], logged: readonly RunRecord[], limit: number): RunRecord[] {
  const byRun = new Map<string, RunRecord>();
  for (const r of [...live, ...logged]) byRun.set(r.run, r);
  return [...byRun.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.run.localeCompare(a.run)).slice(0, Math.max(0, limit));
}
