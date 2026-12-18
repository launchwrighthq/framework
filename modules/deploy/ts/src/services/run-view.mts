// What `lw deploy runs` reads from a run store, and the lines it prints.
import type { RunStore } from '../drivers/run-store/contract.mts';
import { logMilestones, MILESTONE_PREFIX } from './progress.mts';
import { currentStep, progressOf, type RunRecord, runVerdict, type RunVerdict, type StepRecord } from './run-record.mts';
import { stepLine } from './step-lines.mts';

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

/** A step of a run line with its latest milestone: `<step>: <milestone>`, else the step name. */
function withMilestone(step: StepRecord | undefined): string {
  if (step === undefined) return '-';
  const latest = progressOf(step)?.text;
  return latest === undefined ? step.name : `${step.name}: ${latest}`;
}

/** The step a run line names: where a running or lost run is, the failed step of a failed run. */
function stepOf(run: ViewedRun): string {
  if (run.verdict === 'running' || run.verdict === 'lost') return withMilestone(currentStep(run));
  if (run.verdict === 'failed') return withMilestone(run.steps.find((s) => s.state === 'failed'));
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

/** The milestones of each step of a run, read from its step logs. A step without a log has none. */
export async function runMilestones(store: RunStore, run: RunRecord): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const s of run.steps) {
    const log = await store.stepLog(run.environment, run.run, s.name);
    out.set(s.name, log === null ? [] : logMilestones(log));
  }
  return out;
}

/**
 * The text of the step line of one step in the view of a run. A running step gives its latest
 * milestone, a failed step the error after its latest milestone, an ended step its `done` text,
 * else its title and summary. A record of an older run has no title and no milestone, and reads
 * as before.
 */
function viewText(s: StepRecord): string | undefined {
  const latest = progressOf(s)?.text;
  if (s.state === 'running') return latest ?? s.title;
  if (s.state === 'failed') {
    const error = s.error ?? s.summary;
    return latest === undefined ? error : `after "${latest}"${error === undefined ? '' : `: ${error}`}`;
  }
  if (s.state === 'queued' || s.state === 'skipped') return undefined;
  if (s.state === 'changed' && s.done !== undefined) return s.done;
  return s.title !== undefined && s.summary ? `${s.title}: ${s.summary}` : (s.summary ?? s.title);
}

/**
 * One line per step of a run. A queued or running step has no duration. With `milestones`, each
 * milestone of a step follows its line as `  > <text>`.
 */
export function runStepLines(run: RunRecord, milestones?: ReadonlyMap<string, readonly string[]>): string[] {
  return run.steps.flatMap((s) => [
    stepLine(s.name, s.state, s.state === 'queued' || s.state === 'running' ? null : s.ms, viewText(s)),
    ...(milestones?.get(s.name) ?? []).map((text) => `${MILESTONE_PREFIX}${text}`),
  ]);
}

/** The records with `milestones: [{ text }]` in each step entry, as `--json --milestones` prints them. */
export function withMilestones<R extends RunRecord>(runs: readonly R[], milestones: ReadonlyMap<string, readonly string[]>): R[] {
  return runs.map((r) => ({ ...r, steps: r.steps.map((s) => ({ ...s, milestones: (milestones.get(s.name) ?? []).map((text) => ({ text })) })) }));
}
