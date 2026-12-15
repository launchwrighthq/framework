// What `lw deploy runs` reads from a run store, and the lines it prints.
import type { RunStore } from '../drivers/run-store/contract.mts';
import { stepLine } from './run-engine.mts';
import { currentStep, type RunRecord, runVerdict, type RunVerdict } from './run-record.mts';

/** A record with the verdict of a reader at one time, as `lw deploy runs --json` prints it. */
export type ViewedRun = RunRecord & { verdict: RunVerdict };

/** Adds the verdict at `now` to each record. */
export function withVerdicts(records: readonly RunRecord[], now: Date, lostMs: number): ViewedRun[] {
  return records.map((r) => ({ ...r, verdict: runVerdict(r, now, lostMs) }));
}

/**
 * The newest `limit` runs of `environment`, or of each environment of the store when it is
 * undefined. The runs of all environments are newest first by `startedAt`, then by run id.
 */
export async function storeRuns(store: RunStore, environment: string | undefined, limit: number): Promise<RunRecord[]> {
  const environments = environment === undefined ? await store.environments() : [environment];
  const runs: RunRecord[] = [];
  for (const env of environments) runs.push(...(await store.runs(env, limit)));
  return runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.run.localeCompare(a.run));
}

/** One run of `environment`: from the newest `recent` runs, else from the log, or undefined. */
export async function storeRun(store: RunStore, environment: string, run: string, recent: number): Promise<RunRecord | undefined> {
  return (await store.runs(environment, recent)).find((r) => r.run === run) ?? (await store.log.read(environment)).find((r) => r.run === run);
}

/** The step a run line names: where a running or lost run is, the failed step of a failed run. */
function stepOf(run: ViewedRun): string {
  if (run.verdict === 'running' || run.verdict === 'lost') return currentStep(run)?.name ?? '-';
  if (run.verdict === 'failed') return run.steps.find((s) => s.state === 'failed')?.name ?? '-';
  return '-';
}

/** The end of a run: its finish, the last heartbeat of a lost run, now for a running run, else the start plus its step times. */
function endOf(run: ViewedRun, now: Date): number {
  if (run.finishedAt !== undefined) return Date.parse(run.finishedAt);
  if (run.verdict === 'running') return now.getTime();
  if (run.verdict === 'lost') return Date.parse(run.heartbeatAt ?? run.startedAt);
  return Date.parse(run.startedAt) + run.steps.reduce((sum, s) => sum + (Number.isFinite(s.ms) ? s.ms : 0), 0);
}

/** `42s` below a minute, `12m05s` from one minute, `?` for a time that does not parse. */
function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '?';
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m${String(total % 60).padStart(2, '0')}s`;
}

/** What a run line adds at its end: the error of the failed step, or the last heartbeat of a lost run. */
function noteOf(run: ViewedRun): string | undefined {
  if (run.verdict === 'lost') return `heartbeat ${run.heartbeatAt ?? run.startedAt}`;
  if (run.verdict !== 'failed') return undefined;
  const error = run.steps.find((s) => s.state === 'failed')?.error;
  return error === undefined ? undefined : error.replace(/\s+/g, ' ').trim();
}

/**
 * One line of a run: run id, environment, verdict, step, host, short commit, start time and
 * duration, then the error of a failed run or the last heartbeat of a lost run.
 */
export function runLine(run: ViewedRun, now: Date): string {
  const note = noteOf(run);
  return [
    run.run.padEnd(20),
    run.environment.padEnd(12),
    run.verdict.padEnd(7),
    stepOf(run).padEnd(12),
    run.host.padEnd(12),
    run.commit.slice(0, 7).padEnd(7),
    run.startedAt,
    duration(endOf(run, now) - Date.parse(run.startedAt)),
    ...(note === undefined ? [] : [note]),
  ].join(' ');
}

/** One line per step of a run, as `lw deploy run` prints them. A queued step has no duration. */
export function runStepLines(run: RunRecord): string[] {
  return run.steps.map((s) => stepLine(s.name, s.state, s.state === 'queued' ? null : s.ms, s.summary ?? s.error));
}
