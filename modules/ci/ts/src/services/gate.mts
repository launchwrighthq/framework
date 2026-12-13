// `lw verify`: the gate steps from config `ci.gate`, with test impact and a time budget
// per step. A step that the changed files do not touch is skipped, and a step over its budget
// fails, unless `unbudgeted` names it. Up to `parallel` steps run at one time; a step with
// `after` waits for those steps.
import { type Clock, messageOf, systemClock } from '@launchwrighthq/kernel';
import { GATE_RESULT_PREFIX } from '@launchwrighthq/testing/commands';
import type { GateStep, ProcessLimits } from '../config.mts';
import { changedFiles, touches } from './impact.mts';
import { runProcess } from './process.mts';
import { changedSince, type GateRecord, readRecord, recordOf, snapshot, writeRecord } from './record.mts';

/** `hung`: the step ran past its time budget, and the gate killed it. */
export type StepState = 'ok' | 'fail' | 'hung' | 'skip';

export interface StepReport {
  name: string;
  state: StepState;
  /** Wall time in milliseconds. 0 for a skipped step. */
  ms: number;
  /** The exit code, when the step ran to its end. */
  code?: number;
  /** Why the step was skipped or failed, in words. */
  reason?: string;
  /** True for a step that `--retry-failed` carried green from the last record. */
  carried?: boolean;
  /** The last `verify: failures <json>` line that a failed step printed, when it printed one. */
  resultLine?: string;
}

export interface GateOptions {
  /** The project root: each step runs here with `bash -c`. */
  root: string;
  steps: GateStep[];
  /** The branch to compare with for test impact. */
  base: string;
  /** The budget of a step without its own `budgetMs`. */
  budgetMs: number;
  /** The names of the steps that run with no budget kill, because an outer watchdog limits them. */
  unbudgeted?: ReadonlySet<string>;
  /** The number of steps that run at one time. Default 1: one after another. */
  parallel?: number;
  /** Runs every step, without test impact. */
  all?: boolean;
  /** Writes the record of the run to `.lw/verify/record.json`, which `retryFailed` reads. */
  record?: boolean;
  /**
   * Carries a step green when the last record says it passed with the same command, and no file
   * changed since then touches it. The other steps run with the usual test impact.
   */
  retryFailed?: GateRecord | undefined;
  /** The env of each step. The default is this process's env. */
  env?: NodeJS.ProcessEnv;
  /** One line per step, with its duration, and the gate's header lines. */
  out: (line: string) => void;
  /** The output of a failed step. */
  err: (line: string) => void;
  /** The time source of the step durations. Default: `systemClock`. */
  clock?: Clock;
  /** The budgets of the git calls and of the kill of a step. Default: the defaults of config section `ci`. */
  limits?: ProcessLimits;
}

export interface GateReport {
  ok: boolean;
  steps: StepReport[];
  /** The changed files, or null when the gate ran every step. */
  changed: string[] | null;
}

/** The lines of a failed step's output that the gate prints. */
const FAILED_TAIL = 40;

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** The one line of a step, for example `ok    typecheck  12.3s`. */
export function stepLine(r: StepReport, width: number): string {
  const name = r.name.padEnd(width);
  if (r.state === 'skip') return `skip  ${name}  -      ${r.reason ?? ''}`.trimEnd();
  const tail = r.state === 'ok' ? '' : `  ${r.reason ?? ''}`;
  return `${r.state.padEnd(4)}  ${name}  ${seconds(r.ms).padStart(6)}${tail}`.trimEnd();
}

async function runStep(step: GateStep, opts: GateOptions): Promise<{ report: StepReport; tail: string[] }> {
  const budget = opts.unbudgeted?.has(step.name) === true ? null : (step.budgetMs ?? opts.budgetMs);
  const lines: string[] = [];
  let resultLine: string | undefined;
  const clock = opts.clock ?? systemClock;
  const started = clock.now();
  const r = await runProcess('bash', ['-c', step.cmd], {
    cwd: opts.root,
    ...(opts.env ? { env: opts.env } : {}),
    onLine: (l) => {
      if (l.startsWith(GATE_RESULT_PREFIX)) resultLine = l;
      lines.push(l);
      if (lines.length > FAILED_TAIL) lines.shift();
    },
    timeoutMs: budget,
    ...(opts.limits ? { killGraceMs: opts.limits.killGraceMs } : {}),
  });
  const ms = Math.round(clock.now() - started);
  let report: StepReport;
  if (r.timedOut && budget !== null) report = { name: step.name, state: 'hung', ms, reason: `no end within its ${seconds(budget)} budget, killed` };
  else if (r.code !== 0) report = { name: step.name, state: 'fail', ms, code: r.code, reason: `exit ${r.code}` };
  else report = { name: step.name, state: 'ok', ms, code: 0 };
  if (report.state !== 'ok' && resultLine !== undefined) report.resultLine = resultLine;
  return { report, tail: report.state === 'ok' ? [] : lines };
}

/** At most `n` holders at one time. */
function slots(n: number): { take(): Promise<void>; give(): void } {
  let free = n;
  const waiting: Array<() => void> = [];
  return {
    take: () =>
      new Promise<void>((resolve) => {
        if (free > 0) {
          free -= 1;
          resolve();
        } else waiting.push(resolve);
      }),
    give: () => {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    },
  };
}

/** The files that test impact reads, or null with the reason printed when git cannot list them. */
async function impact(opts: GateOptions): Promise<string[] | null> {
  if (opts.all) {
    opts.out('verify: every step (--all)');
    return null;
  }
  let changed: string[] | null = null;
  try {
    changed = await changedFiles(opts.root, opts.base, opts.limits);
    opts.out(`verify: ${changed.length} changed files since ${opts.base}`);
  } catch (err) {
    opts.out(`verify: every step, because the changed files are unknown: ${messageOf(err)}`);
  }
  return changed;
}

/** The steps that `--retry-failed` carries green, with the reason printed. */
async function carriedSteps(opts: GateOptions): Promise<Set<string>> {
  const record = opts.retryFailed;
  if (!record) return new Set();
  let since: string[] | null = null;
  try {
    since = await changedSince(opts.root, record, opts.limits);
  } catch (err) {
    opts.out(`verify: --retry-failed carries nothing, because the files changed since ${record.commit.slice(0, 12)} are unknown: ${messageOf(err)}`);
  }
  if (since === null) return new Set();
  const carried = opts.steps.filter((s) => record.steps[s.name]?.passed === true && record.steps[s.name]?.cmd === s.cmd && (since.length === 0 || !touches(s, since)));
  opts.out(`verify: --retry-failed: ${since.length} files changed since the last run at ${record.commit.slice(0, 12)}; ${carried.length} passed steps carried`);
  return new Set(carried.map((s) => s.name));
}

/**
 * Runs the gate. Test impact needs git: when git cannot list the changed files, the gate says
 * why and runs every step. Every step runs, also after a failure, so one run reports them all.
 * A step with `after` starts when each named step has ended, whatever its result. The report
 * prints one line per step in config order, as soon as the step and every step before it ended.
 */
export async function runGate(opts: GateOptions): Promise<GateReport> {
  const changed = await impact(opts);
  const carried = await carriedSteps(opts);
  const width = Math.max(0, ...opts.steps.map((s) => s.name.length));
  const reports: Array<StepReport | undefined> = opts.steps.map(() => undefined);
  const tails: string[][] = opts.steps.map(() => []);
  let printed = 0;
  const flush = (): void => {
    while (printed < opts.steps.length && reports[printed] !== undefined) {
      opts.out(stepLine(reports[printed] as StepReport, width));
      for (const l of tails[printed] as string[]) opts.err(`  | ${l}`);
      printed += 1;
    }
  };
  const pool = slots(Math.max(1, opts.parallel ?? 1));
  const ended = new Map<string, Promise<void>>();
  const clock = opts.clock ?? systemClock;
  const started = clock.now();
  for (const [i, step] of opts.steps.entries()) {
    const waits = (step.after ?? []).map((name) => ended.get(name) ?? Promise.resolve());
    const done = Promise.all(waits).then(async () => {
      let result: { report: StepReport; tail: string[] };
      if (carried.has(step.name)) result = { report: { name: step.name, state: 'skip', ms: 0, reason: 'passed in the last run, --retry-failed', carried: true }, tail: [] };
      else if (changed !== null && !touches(step, changed)) result = { report: { name: step.name, state: 'skip', ms: 0, reason: 'no changed file matches when' }, tail: [] };
      else {
        await pool.take();
        try {
          result = await runStep(step, opts);
        } finally {
          pool.give();
        }
      }
      reports[i] = result.report;
      tails[i] = result.tail;
      flush();
    });
    ended.set(step.name, done);
  }
  await Promise.all(ended.values());
  const steps = reports as StepReport[];
  const ok = steps.every((r) => r.state === 'ok' || r.state === 'skip');
  opts.out(`verify: ${ok ? 'green' : 'red'} in ${seconds(Math.round(clock.now() - started))}`);
  if (opts.record) await saveRecord(opts, steps);
  return { ok, steps, changed };
}

/** Writes the record of this run. Without git there is no commit to name, so the gate says so and writes none. */
async function saveRecord(opts: GateOptions, steps: StepReport[]): Promise<void> {
  let snap: Awaited<ReturnType<typeof snapshot>>;
  try {
    snap = await snapshot(opts.root, opts.limits);
  } catch (err) {
    opts.out(`verify: no record of this run, because git cannot name the commit: ${messageOf(err)}`);
    return;
  }
  const before = opts.retryFailed ?? (await readRecord(opts.root));
  await writeRecord(opts.root, recordOf(snap, opts.base, opts.steps, steps, before));
}
