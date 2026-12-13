// The run of a `lw test` plan: test services, Vitest, pytest, then Playwright
// for the e2e files, and the run record. Re-runs of failed files, repeats with new seeds and
// stress loops are passes of one run.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { CAPABILITIES_ENV, CAPABILITY_PROBES, type CapabilityProbes, checkCapabilities, declaredIn } from './capabilities.mts';
import { checkRecordId, type FileResult, type Plan, PROGRESS_FILES, type RunnerReport, type RunRecord, STOPPED_CODE } from './record.mts';
import { MAX_SEED } from './seed.mts';
import { tierOf } from './tiers.mts';
import type { WorkerReport } from './workers.mts';

/** What a runner gets for one pass. */
export interface RunnerCall {
  root: string;
  /** The test files, or null for every test file of the runner (a full plan). */
  files: string[] | null;
  /** The variables to add to the runner env: `LW_TEST_*` and the test service URLs. */
  env: Record<string, string>;
  /** More runner words before the files, such as `-m <marker> -n <workers>` of a pytest pass. */
  args?: string[];
  coverage: boolean;
  /** Each output line of the runner. */
  out: (line: string) => void;
  /** Aborts when SIGTERM stops the run. The runner then stops its child and returns. */
  signal?: AbortSignal;
}

export interface RunnerResult {
  code: number;
  /** The last 40 output lines. */
  tail: string[];
}

/** Runs one test runner. It writes its record files into `env.LW_TEST_RECORD_DIR`. */
export type Runner = (call: RunnerCall) => Promise<RunnerResult>;

/** The busy loops of `--stress`. */
export interface Stress {
  start(count: number): { stop(): Promise<void> };
}

export interface RunOptions {
  root: string;
  seed: number;
  workers: WorkerReport;
  target: string;
  machine: string;
  git: { commit: string; dirty: boolean };
  /** `playwright` runs the e2e files. Without it, a plan with e2e files crashes with a warning. */
  runners: { vitest: Runner; pytest: Runner; playwright?: Runner };
  out: (line: string) => void;
  clock: Clock;
  /** Starts the test services of an `integration` plan and returns their env. */
  services: (plan: Plan, root: string) => Promise<Record<string, string>>;
  /** Give each runner no file list: a full plan without a shard or a re-run. */
  runAll?: boolean;
  /** `--failed`: only these files run, also outside the plan. Empty: the plan runs. */
  failedFirst?: string[];
  /**
   * Aborts on SIGTERM. The runner of the moment stops, no other runner starts, and the record
   * keeps the files of the progress files with every other planned file `unfinished`.
   */
  stop?: AbortSignal;
  /** `--repeat <n>`: the files run `n` times, each time with a new seed, until the first red pass. */
  repeat?: number;
  /** `--stress`: busy loops on every CPU during the passes. */
  stress?: Stress | null;
  live?: string[];
  record?: boolean;
  updateGolden?: boolean;
  coverage?: boolean;
  /** The record before this run: pytest orders its files by these durations. */
  lastRecord?: RunRecord | null;
  /** Warnings of the plan, for example the expect-line check. */
  warnings?: string[];
  /** How many records stay in `.lw/test-runs/`. Default 20. */
  keep?: number;
  /** More variables for every runner, for example `LW_TEST_WORKERS` from the config. */
  env?: Record<string, string>;
  /** `testing.workerCaps`: a pytest marker and its worker cap. Each marker runs in a pytest pass of its own. */
  workerCaps?: Record<string, number>;
  /** The probes of the capabilities that the files declare with `needs(...)`. Default `CAPABILITY_PROBES`. */
  capabilities?: CapabilityProbes;
}

type RunnerName = 'vitest' | 'pytest' | 'playwright';

/** One pytest pass of a run: its marker expression (null: every test), its worker count and its pytest words. */
export interface PytestPass {
  marker: string | null;
  workers: number;
  args: string[];
}

const RECORDS = join('.lw', 'test-runs');
/**
 * The record file of a remote-style run, under `.lw/test-runs/`: `--args-from-env` writes it on
 * every exit, and the `gate` workflow uploads it as an artifact for the `actions` target.
 */
export const REMOTE_RECORD_FILE = '.lw/test-runs/remote/record.json';
const KEEP = 20;
/** pytest exit codes: 4 a usage error (the plugin refused the layout or an argument), 5 no tests. */
const PYTEST_PLAN_ERRORS = [4, 5];
/** The codes the guards throw. A dotted name such as `launchwright.testing.services.plugin` in a traceback is no code. */
const GUARD_CODE = /(?<![\w.])testing\.(network|process|env|fs|host|layout|services|teardown|skip|parametrize|capability)\b/;
/** The codes of a runner that stops before any test runs: the run is an error, not a crash. */
const RUNNER_ERRORS = ['testing.e2e.config'];
/** pytest exit code 5: no test matched. A pytest pass of `pytestPasses` may select none. */
const PYTEST_NO_TESTS = 5;

/** The result files that each runner writes into `LW_TEST_RECORD_DIR`. */
const RESULT_FILES: Record<RunnerName, [string, string]> = {
  vitest: ['vitest-files.json', 'vitest-summary.json'],
  pytest: ['pytest-results.json', 'pytest-summary.json'],
  playwright: ['playwright-files.json', 'playwright-summary.json'],
};

type Outcome = RunRecord['status'];
const SEVERITY: Outcome[] = ['green', 'red', 'error', 'crash', 'stopped'];
const EXIT: Record<Outcome, RunRecord['exitCode']> = { green: 0, red: 1, error: 2, crash: 3, stopped: STOPPED_CODE };

function worst(a: Outcome, b: Outcome): Outcome {
  return SEVERITY.indexOf(a) >= SEVERITY.indexOf(b) ? a : b;
}

/** The runner of a test file: pytest for Python, Playwright for `*.e2e.mts`, else Vitest. */
export function runnerOf(file: string): RunnerName {
  if (file.endsWith('.py')) return 'pytest';
  return file.endsWith('.e2e.mts') ? 'playwright' : 'vitest';
}

/** The plan files by runner. */
export function splitByRunner(files: string[]): Record<RunnerName, string[]> {
  const of = (name: RunnerName): string[] => files.filter((f) => runnerOf(f) === name);
  return { vitest: of('vitest'), pytest: of('pytest'), playwright: of('playwright') };
}

/**
 * The pytest passes of a run: one pass per capped marker with `-n min(cap, workers)`, then
 * the rest with `-m "not (<m1> or <m2>)"`. With no cap, one pass with no extra word. One worker
 * runs in the pytest process (`-n 0`), as the plugin does for a worker count of 1.
 */
export function pytestPasses(caps: Record<string, number>, workers: number): PytestPass[] {
  const markers = Object.keys(caps).sort();
  if (markers.length === 0) return [{ marker: null, workers, args: [] }];
  const capped = markers.map((marker) => {
    const n = Math.min(caps[marker] as number, workers);
    return { marker, workers: n, args: ['-m', marker, ...(n > 1 ? ['-n', String(n), '--dist', 'loadfile'] : ['-n', '0'])] };
  });
  const rest = `not (${markers.join(' or ')})`;
  return [...capped, { marker: rest, workers, args: ['-m', rest] }];
}

/** The seed of repeat `i` (0 is the run seed): a new seed each time, the same for the same run seed. */
export function repeatSeed(seed: number, i: number): number {
  return ((seed - 1 + i * 7919) % MAX_SEED) + 1;
}

async function readJson<T>(file: string): Promise<T | null> {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (cause) {
    throw new LaunchwrightError('testing.record', `${file} is not valid JSON. The runner wrote a broken record file.`, { cause, context: { file } });
  }
}

/**
 * The file results of a progress file, one line per ended file. A last line without its newline
 * is a write that the stop cut, and stays out.
 */
async function readProgress(file: string): Promise<FileResult[]> {
  if (!existsSync(file)) return [];
  const lines = (await readFile(file, 'utf8')).split('\n').slice(0, -1);
  return lines.map((line) => {
    try {
      return JSON.parse(line) as FileResult;
    } catch (cause) {
      throw new LaunchwrightError('testing.record', `${file} holds a line that is not valid JSON. The runner wrote a broken progress file.`, { cause, context: { file } });
    }
  });
}

/** The newest record in `<root>/.lw/test-runs/`, or null. */
export async function lastRecord(root: string): Promise<RunRecord | null> {
  const dir = join(root, RECORDS);
  if (!existsSync(dir)) return null;
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  const name = names.at(-1);
  return name === undefined ? null : readJson<RunRecord>(join(dir, name));
}

/**
 * Writes `rec` to `<root>/.lw/test-runs/<id>.json` and keeps the newest `keep` records. An id that
 * is no safe file name, or a path outside the folder, throws `testing.record` and writes nothing.
 */
export async function saveRecord(root: string, rec: RunRecord, keep: number = KEEP): Promise<void> {
  const dir = resolve(root, RECORDS);
  const file = resolve(dir, `${checkRecordId(rec.id)}.json`);
  if (dirname(file) !== dir) throw new LaunchwrightError('testing.record', `the run record ${rec.id} resolves to ${file}, outside ${dir}.`, { context: { id: rec.id } });
  await mkdir(dir, { recursive: true });
  await writeFile(file, `${JSON.stringify(rec, null, 2)}\n`);
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  for (const name of names.slice(0, Math.max(0, names.length - keep))) await rm(join(dir, name));
}

/** Writes `rec` to `<root>/.lw/test-runs/remote/record.json`. `lastRecord` reads no subfolder, so it never reads this file. */
export async function saveRemoteRecord(root: string, rec: RunRecord): Promise<void> {
  const file = join(root, REMOTE_RECORD_FILE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(rec, null, 2)}\n`);
}

interface Pass {
  files: FileResult[];
  workers: WorkerReport | null;
  skips: number;
  xfails: { test: string; reason: string }[];
  runners: RunnerReport[];
  warnings: string[];
  outcome: Outcome;
}

interface Summary {
  skips?: number;
  xfails?: { test: string; reason: string }[];
  /** The worker inputs that the runner itself read. */
  workers?: WorkerReport | null;
}

/** The pass of a runner that did not run: no file result, one runner entry, and why. */
function stopped(name: RunnerName, exitCode: number, warning: string, outcome: Outcome): Pass {
  return { files: [], workers: null, skips: 0, xfails: [], runners: [{ runner: name, exitCode, durationMs: 0, tail: [] }], warnings: [warning], outcome };
}

/**
 * One runner on one file list, with its record files in `dir`. The result files say what ran; the
 * exit code and the output say what broke. A pytest pass of `pytestPasses` that selects no test is green.
 */
async function runRunner(name: RunnerName, files: string[] | null, seed: number, dir: string, env: Record<string, string>, opts: RunOptions, pass: PytestPass | null = null): Promise<Pass> {
  const runner = opts.runners[name];
  if (runner === undefined) return stopped(name, 127, `${name} did not start: lw test has no ${name} runner`, 'crash');
  const folder = dirname(dir);
  await mkdir(dir, { recursive: true });
  const callEnv: Record<string, string> = { ...env, LW_TEST_SEED: String(seed), LW_TEST_RECORD_DIR: dir };
  if (name === 'pytest' && opts.lastRecord) {
    const durations = opts.lastRecord.files.filter((f) => f.runner === 'pytest').map((f) => ({ path: f.path, durationMs: f.durationMs }));
    const file = join(folder, 'pytest-durations.json');
    await writeFile(file, JSON.stringify({ files: durations }));
    callEnv.LW_TEST_DURATIONS = file;
  }
  const started = opts.clock.now();
  let result: RunnerResult;
  try {
    result = await runner({ root: opts.root, files, env: callEnv, coverage: opts.coverage === true, out: opts.out, ...(pass ? { args: pass.args } : {}), ...(opts.stop ? { signal: opts.stop } : {}) });
  } catch (err) {
    if (err instanceof LaunchwrightError && RUNNER_ERRORS.includes(err.code)) return stopped(name, 2, `${err.code}: ${err.message}`, 'error');
    // `testing.process`: the command did not start. `testing.runner`: the runner entry is missing.
    if (!(err instanceof LaunchwrightError) || (err.code !== 'testing.process' && err.code !== 'testing.runner')) throw err;
    return stopped(name, 127, `${name} did not start: ${err.message}`, 'crash');
  }
  const durationMs = opts.clock.now() - started;
  if (opts.stop?.aborted) {
    const files = name === 'playwright' ? [] : await readProgress(join(dir, PROGRESS_FILES[name]));
    return { files, workers: null, skips: 0, xfails: [], runners: [{ runner: name, exitCode: result.code, durationMs, tail: result.tail }], warnings: [], outcome: 'stopped' };
  }
  const [resultsFile, summaryFile] = RESULT_FILES[name];
  const results = await readJson<FileResult[]>(join(dir, resultsFile));
  const summary = (await readJson<Summary>(join(dir, summaryFile))) ?? {};
  const tail = result.code === 0 ? [] : result.tail;
  const warnings: string[] = [];
  let outcome: Outcome = 'green';
  if (results === null) {
    const guard = (name === 'pytest' && PYTEST_PLAN_ERRORS.includes(result.code)) || tail.some((l) => GUARD_CODE.test(l));
    outcome = guard ? 'error' : 'crash';
    warnings.push(`${name} exited ${result.code} before it wrote its results`);
  } else if (results.some((f) => f.status === 'crash')) {
    outcome = 'crash';
  } else if (results.some((f) => f.status === 'fail')) {
    outcome = 'red';
  } else if (result.code !== 0 && !(pass?.marker && result.code === PYTEST_NO_TESTS)) {
    outcome = tail.some((l) => GUARD_CODE.test(l)) || (name === 'pytest' && PYTEST_PLAN_ERRORS.includes(result.code)) ? 'error' : 'crash';
    warnings.push(`${name} exited ${result.code} with no failed file`);
  }
  return {
    files: results ?? [],
    workers: summary.workers ?? null,
    skips: summary.skips ?? 0,
    xfails: summary.xfails ?? [],
    runners: [{ runner: name, exitCode: result.code, durationMs, tail, ...(pass?.marker ? { marker: pass.marker, workers: pass.workers } : {}) }],
    warnings,
    outcome,
  };
}

/** The runner calls of one pass: Vitest, the pytest passes of `pytestPasses`, then Playwright. */
function runnerCalls(files: string[], folder: string, opts: RunOptions): Array<{ name: RunnerName; files: string[] | null; dir: string; pass: PytestPass | null }> {
  const split = splitByRunner(files);
  const all = opts.runAll === true;
  const passes = pytestPasses(opts.workerCaps ?? {}, opts.workers.workers);
  return [
    ...(split.vitest.length > 0 ? [{ name: 'vitest' as const, files: all ? null : split.vitest, dir: join(folder, 'vitest'), pass: null }] : []),
    ...(split.pytest.length > 0
      ? passes.map((p, i) => ({ name: 'pytest' as const, files: all ? null : split.pytest, dir: join(folder, passes.length > 1 ? `pytest-${i + 1}` : 'pytest'), pass: p.marker === null ? null : p }))
      : []),
    // Playwright gets its files also in a full plan: the e2e tier is never the default.
    ...(split.playwright.length > 0 ? [{ name: 'playwright' as const, files: split.playwright, dir: join(folder, 'playwright'), pass: null }] : []),
  ];
}

/** Vitest, pytest, then Playwright, each with the full worker budget, and a capped marker with its cap. */
async function runPass(files: string[], seed: number, folder: string, env: Record<string, string>, opts: RunOptions): Promise<Pass> {
  const total: Pass = { files: [], workers: null, skips: 0, xfails: [], runners: [], warnings: [], outcome: 'green' };
  for (const call of runnerCalls(files, folder, opts)) {
    if (opts.stop?.aborted) break;
    const pass = await runRunner(call.name, call.files, seed, call.dir, env, opts, call.pass);
    total.files.push(...pass.files);
    total.workers ??= pass.workers;
    total.skips += pass.skips;
    total.xfails.push(...pass.xfails);
    total.runners.push(...pass.runners);
    total.warnings.push(...pass.warnings);
    total.outcome = worst(total.outcome, pass.outcome);
  }
  return total;
}

function mergeFiles(into: Map<string, FileResult>, files: FileResult[]): void {
  for (const f of files) {
    const before = into.get(f.path);
    if (before === undefined || before.status === 'pass') into.set(f.path, f);
  }
}

/** The env that every runner of the run gets. */
function runEnv(opts: RunOptions, services: Record<string, string>): Record<string, string> {
  return {
    ...opts.env,
    ...services,
    ...(opts.live && opts.live.length > 0 ? { LW_TEST_LIVE: opts.live.join(',') } : {}),
    ...(opts.record ? { LW_TEST_RECORD_HTTP: '1' } : {}),
    ...(opts.updateGolden ? { LW_TEST_UPDATE_GOLDEN: '1' } : {}),
  };
}

/** A result for each planned file that has none: the run stopped before the file ended. */
function unfinishedResults(planned: string[], done: Map<string, FileResult>): FileResult[] {
  return planned.filter((f) => !done.has(f)).map((path) => ({ path, runner: runnerOf(path), tier: tierOf(path), status: 'unfinished', durationMs: 0, tests: 0, failures: [] }));
}

/**
 * Runs the files `repeat` times, each time with a new seed, until the first pass that is not
 * green. Returns the seed of the last pass. `--failed` files go to the runners as a list.
 */
async function runRepeats(files: string[], folder: string, env: Record<string, string>, opts: RunOptions, record: (pass: Pass) => Outcome): Promise<number> {
  const repeats = Math.max(1, opts.repeat ?? 1);
  const runAll = opts.runAll === true && (opts.failedFirst ?? []).length === 0;
  let seed = opts.seed;
  for (let i = 0; i < repeats && files.length > 0; i++) {
    seed = repeatSeed(opts.seed, i);
    if (repeats > 1) opts.out(`lw test: repeat ${i + 1}/${repeats} seed ${seed}`);
    if (record(await runPass(files, seed, join(folder, `pass-${i + 1}`), env, { ...opts, runAll })) !== 'green') break;
  }
  return seed;
}

/**
 * Runs `plan` and writes its record to `.lw/test-runs/<id>.json`. The record says green (0), red
 * (1: a test failed), error (2: a guard, a plan or a service error), crash (3: a runner or a
 * worker stopped) or stopped (143: `opts.stop` aborted). A stopped record keeps the files that
 * ended and marks every other planned file `unfinished`.
 */
export async function runPlan(plan: Plan, opts: RunOptions): Promise<RunRecord> {
  const startedAt = opts.clock.date();
  const id = startedAt.toISOString().replace(/[:.]/g, '-');
  const folder = join(opts.root, RECORDS, id);
  const files = new Map<string, FileResult>();
  const warnings = [...(opts.warnings ?? [])];
  const runners: RunnerReport[] = [];
  let skips = 0;
  const xfails: { test: string; reason: string }[] = [];
  let outcome: Outcome = 'green';
  let seed = opts.seed;
  let workers: WorkerReport | null = null;

  const record = (pass: Pass): Outcome => {
    mergeFiles(files, pass.files);
    workers ??= pass.workers;
    skips += pass.skips;
    xfails.push(...pass.xfails.filter((x) => !xfails.some((y) => y.test === x.test)));
    runners.push(...pass.runners);
    warnings.push(...pass.warnings);
    outcome = worst(outcome, pass.outcome);
    return outcome;
  };

  // With --failed only the failed files run, also when the plan does not hold them.
  const failed = opts.failedFirst ?? [];
  const toRun = failed.length > 0 ? failed : plan.files;
  // Each capability that a file to run declares is probed once, here, before any runner starts.
  const found = checkCapabilities(declaredIn(opts.root, toRun), opts.capabilities ?? CAPABILITY_PROBES);
  if (found.error !== null) {
    warnings.push(`${found.error.code}: ${found.error.message}`);
    outcome = 'error';
  }

  let services: Record<string, string> = {};
  const failedIntegration = failed.some((f) => tierOf(f) === 'integration');
  if (outcome === 'green' && !opts.stop?.aborted && (plan.tiers.includes('integration') || failedIntegration)) {
    try {
      services = await opts.services(plan, opts.root);
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
      warnings.push(`${err.code}: ${err.message}`);
      outcome = 'error';
    }
  }

  if (outcome === 'green' && !opts.stop?.aborted) {
    const env = { ...runEnv(opts, services), ...(found.present.length > 0 ? { [CAPABILITIES_ENV]: found.present.join(',') } : {}) };
    const stress = opts.stress ? opts.stress.start(opts.workers.cpus) : null;
    try {
      seed = await runRepeats(toRun, folder, env, opts, record);
    } finally {
      await stress?.stop();
      await rm(folder, { recursive: true, force: true });
    }
  }
  if (opts.stop?.aborted) {
    outcome = 'stopped';
    for (const f of unfinishedResults(toRun, files)) files.set(f.path, f);
  }

  const rec: RunRecord = {
    id,
    started: startedAt.toISOString(),
    commit: opts.git.commit,
    dirty: opts.git.dirty,
    seed,
    target: opts.target,
    machine: opts.machine,
    plan,
    workers: workers ?? opts.workers,
    files: [...files.values()],
    skips,
    xfails,
    warnings,
    status: outcome,
    exitCode: EXIT[outcome],
    durationMs: opts.clock.now() - startedAt.getTime(),
    runners,
  };
  await saveRecord(opts.root, rec, opts.keep ?? KEEP);
  return rec;
}
