// `lw test`: hand the run to `devbox verify` on this machine or on a target, which selects the steps
// and the test files. `--direct` starts the runners here: Vitest, then pytest, then Playwright. Both
// write the run record. `lw test plan` prints what would run.
// `lw test lint|services|gc|targets|rules` load `./test-<sub>.mts`.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { type TestingConfig, testingConfig } from '../config.mts';
import { GATE_RESULT_PREFIX, gateResultLine, parseGateResultLine, testFailure, unattributed } from '../services/gate-result.mts';
import { expectLineWarnings, gitState } from '../services/impact.mts';
import { laneDir, withLane } from '../services/lanes.mts';
import { excludeFolders, planTests, type Selection } from '../services/plan.mts';
import { pythonEnvProblem } from '../services/python-env.mts';
import { playwrightRunner } from '../services/playwright-runner.mts';
import { pytestRunner } from '../services/pytest-runner.mts';
import { insidePath, type Plan, parseRunRecord, printable, type RunRecord } from '../services/record.mts';
import { readRepo } from '../services/repo.mts';
import { encodeRecordLine, formatReport, RERUN_STATUSES } from '../services/report.mts';
import { lastRecord, type Runner, type RunOptions, runPlan, saveRecord, saveRemoteRecord, type Stress, splitByRunner } from '../services/run.mts';
import { runSeed } from '../services/seed.mts';
import { parseShard, type Shard, shardFiles } from '../services/shard.mts';
import { NO_DEVBOX_CODES, pickTarget, runsVerify, type TestTargetManager, targetManager } from '../services/targets.mts';
import { busyLoops } from '../services/stress.mts';
import { one, parseTestArgs, placeOf, placeWords, runnerFlags, selectionOf, targetArgs, type TestArgs } from '../services/test-args.mts';
import type { ServicesOptions } from '../services/test-services.mts';
import { TIERS, type Tier } from '../services/tiers.mts';
import { vitestRunner } from '../services/vitest-runner.mts';
import { type WorkerReport, workerCount } from '../services/workers.mts';
import type { TestTarget } from '../drivers/target/contract.mts';
import { TESTING_TARGET } from '../tokens.mts';

/** Where `lw test` hears SIGTERM: the process, or an emitter in a test. */
export interface SignalSource {
  on(event: 'SIGTERM', listener: () => void): unknown;
  off(event: 'SIGTERM', listener: () => void): unknown;
}

/** The options of `lw test` and of each `lw test <sub>` command file. */
export interface TestCommandOptions {
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config sections. `lw test` reads `testing` and `ci.base`. */
  config?: Record<string, unknown>;
  /** The folder `lw` ran in: selection paths resolve from here. Default: the process working folder. */
  here?: string;
  /**
   * `CI`, `LW_TEST_ARGS`, `LW_TEST_SEED`, `LW_TEST_WORKERS` and `DEVBOX_TOKENS` come from here.
   * Default: the process env. The CLI gives the name of the project environment here, a string,
   * and then the process env applies.
   */
  env?: Record<string, string | undefined> | string;
  /** The test targets. Default: the TESTING_TARGET of `app`, else a manager of the `testing` config. */
  targets?: TestTargetManager;
  /** The booted app, when the CLI gives one. */
  app?: unknown;
  /** Tests replace the runners, the services, the worker report, the clock and the stress loops. */
  runners?: { vitest: Runner; pytest: Runner; playwright?: Runner };
  services?: RunOptions['services'] | undefined;
  /** Loads `@launchwrighthq/dev` for the default services. Tests replace it. */
  loadDev?: ServicesOptions['loadDev'];
  workers?: WorkerReport;
  clock?: Clock;
  stress?: Stress;
  /** Default: the process. A SIGTERM from it stops a local run or the run of a target with `stops`, which keeps a partial record and exits 143. */
  signals?: SignalSource;
}

/**
 * A `lw test <sub>` module: `./test-<sub>.mts` with this default export. `lw test`
 * always gives `opts`; a test that calls `run` directly can leave it out.
 */
export interface TestSubcommand {
  name: string;
  summary: string;
  run(args: string[], opts?: TestCommandOptions): Promise<number>;
}

const SUBCOMMANDS = ['lint', 'services', 'gc', 'targets', 'rules', 'exec'];

const USAGE = [
  'usage: lw test [paths | modules | apps ...] [--all] [--failed] [--local | --devbox | --target <name>]',
  '       lw test plan [same selection]   what runs and why; nothing runs',
  '       lw test --direct [paths | modules | apps ...] [--tier unit,contract,integration,guards,e2e] [--repeat <n>] [--stress]',
  '               [--seed <n>] [--shard <i>/<n>] [--live <provider> [--record]] [--update-golden] [--coverage] [--list [--count]]',
  '       lw test services up|down|status | gc | targets list|sync [--check] | rules | lint <files>',
  '       lw test exec [--local | --devbox | --target <name>] <command>   one bash -c command on the test target',
  '--local runs devbox verify --local, --devbox runs devbox verify, and --direct starts the test runners here with no selection by devbox.',
];

function wholeNumber(name: string, text: string | undefined, min: number): number | undefined {
  if (text === undefined) return undefined;
  if (!/^\d+$/.test(text) || Number(text) < min) throw new UsageError(`--${name} ${text} is not a whole number of ${min} or more`);
  return Number(text);
}

function tiersOf(text: string | undefined): Tier[] | null {
  if (text === undefined) return null;
  const tiers = text.split(',').map((t) => t.trim());
  const bad = tiers.filter((t) => !(TIERS as readonly string[]).includes(t));
  if (bad.length > 0) throw new UsageError(`--tier ${bad.join(',')} is no tier; use ${TIERS.join(', ')}`);
  return tiers as Tier[];
}

/** `LW_TEST_ARGS`: a JSON list of words, so a remote target passes the arguments with no shell quoting. */
function argsFromEnv(env: Record<string, string | undefined>): string[] {
  const raw = env.LW_TEST_ARGS ?? '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause;
    parsed = null;
  }
  if (!Array.isArray(parsed) || !parsed.every((a) => typeof a === 'string')) {
    throw new UsageError('LW_TEST_ARGS must be a JSON list of strings, for example ["cache","--seed","11"]');
  }
  return parsed.filter((a) => a !== '--args-from-env');
}

export function sectionOf<T>(config: Record<string, unknown> | undefined, name: string): T | undefined {
  const value = config?.[name];
  return typeof value === 'object' && value !== null ? (value as T) : undefined;
}

function printPlan(plan: Plan, out: (line: string) => void): void {
  const width = Math.max(10, ...plan.packages.map((p) => p.name.length));
  const split = splitByRunner(plan.files);
  out(`lw test plan: ${plan.reason}`);
  for (const p of plan.packages) out(`  ${p.name.padEnd(width)} ${p.why}`);
  out(`tiers: ${plan.tiers.join(', ') || '-'}`);
  const e2e = split.playwright.length > 0 ? `, playwright ${split.playwright.length}` : '';
  out(`files: ${plan.files.length} (vitest ${split.vitest.length}, pytest ${split.pytest.length}${e2e})`);
}

/** The weight of a file for `--shard`: its size, the same on every machine of one commit. */
function fileWeights(root: string, files: string[]): Map<string, number> {
  return new Map(files.map((f) => [f, existsSync(resolve(root, f)) ? statSync(resolve(root, f)).size : 1]));
}

async function runSubcommand(sub: string, args: string[], opts: TestCommandOptions): Promise<number> {
  const url = new URL(`./test-${sub}.mts`, import.meta.url);
  const file = fileURLToPath(url);
  if (!existsSync(file)) {
    opts.err(`lw test ${sub}: not installed`);
    return 2;
  }
  const mod = (await import(url.href)) as { default?: Partial<TestSubcommand> };
  const command = mod.default;
  if (typeof command?.run !== 'function') throw new LaunchwrightError('testing.command', `${file} has no default export with a run function`, { context: { file } });
  return command.run(args, opts);
}

/**
 * Loads `../services/test-services.mts` when it exists; without it the run gets no service
 * env. `opts` carries `testing.services`, `testing.buckets` and the two service waits.
 */
async function ensureServices(plan: Plan, root: string, opts: ServicesOptions): Promise<Record<string, string>> {
  const url = new URL('../services/test-services.mts', import.meta.url);
  if (!existsSync(fileURLToPath(url))) return {};
  type Ensure = (plan: Plan, root: string, opts: ServicesOptions) => Promise<Record<string, string>>;
  const mod = (await import(url.href)) as { ensureServices?: Ensure };
  if (typeof mod.ensureServices !== 'function') throw new LaunchwrightError('testing.command', `${fileURLToPath(url)} does not export ensureServices`);
  return mod.ensureServices(plan, root, opts);
}

function envOf(opts: TestCommandOptions): Record<string, string | undefined> {
  return typeof opts.env === 'object' ? opts.env : process.env;
}

interface AppLike {
  has(token: unknown): boolean;
  get(token: unknown): unknown;
}

export function managerOf(opts: TestCommandOptions, cfg: TestingConfig): TestTargetManager {
  if (opts.targets) return opts.targets;
  const app = opts.app as Partial<AppLike> | undefined;
  if (typeof app?.has === 'function' && typeof app.get === 'function' && app.has(TESTING_TARGET)) return app.get(TESTING_TARGET) as TestTargetManager;
  return targetManager(cfg);
}

/** A remote target from config that found no devbox: the warning of the local run that follows. */
interface NoDevbox {
  noDevbox: string;
}

/** The driver of the target `name`. An unknown name is a usage error. */
function targetOf(name: string, opts: TestCommandOptions, cfg: TestingConfig): TestTarget {
  const manager = managerOf(opts, cfg);
  try {
    return manager.driver(name);
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.driver.unknown') {
      throw new UsageError(`target ${name} is unknown. Known targets: ${manager.names().join(', ')}. Use --local or --devbox.`);
    }
    throw err;
  }
}

/** Says that no devbox answered. The run then moves to this machine. */
function noDevbox(name: string, r: { code: string; message: string }, opts: TestCommandOptions): NoDevbox {
  opts.out(`lw test: target ${name} found no devbox, so the tests run on this machine. ${placeWords(name).join(' ')} makes this an error.`);
  return { noDevbox: `target ${name} found no devbox (${r.code}): ${printable(r.message)}` };
}

/** Prints what target `name` would run for `args`, or null for a target that cannot plan. With `fallback`, see `runOnTarget`. */
async function planOnTarget(name: string, args: string[], opts: TestCommandOptions, cfg: TestingConfig, fallback: boolean): Promise<Result | NoDevbox | null> {
  const target = targetOf(name, opts, cfg);
  if (target.plan === undefined) return null;
  const r = await target.plan(args, { cwd: opts.cwd, onLine: (line) => opts.out(printable(line)) });
  if (r.kind === 'ran') return { code: r.code as Result['code'], record: null };
  if (fallback && NO_DEVBOX_CODES.has(r.code)) return noDevbox(name, r, opts);
  opts.err(`lw test plan: target ${name} failed as infrastructure (${r.code}): ${printable(r.message)}`);
  return { code: 2, record: null };
}

/**
 * Runs `lw test` on a target. A test result keeps its record here. An infra result exits 2, runs
 * nothing more and names the command that runs the tests on this machine. With `fallback`, a code
 * of `NO_DEVBOX_CODES` gives `NoDevbox` instead, and the caller runs the tests here. A target with
 * `stops` hears SIGTERM through its signal and resolves with the record of the stop.
 */
async function runOnTarget(name: string, args: string[], opts: TestCommandOptions, cfg: TestingConfig, fallback: boolean): Promise<Result | NoDevbox> {
  const target = targetOf(name, opts, cfg);
  opts.out(`lw test: on target ${name}`);
  // A devbox gate prints a record of its own steps. This run prints one record, of the step `test`.
  // A failed step of that record that no file explains, such as a lint step, makes `test` unattributed.
  let unexplained = false;
  const onLine = (line: string): void => {
    if (!line.startsWith(GATE_RESULT_PREFIX)) return opts.out(printable(line));
    const steps = parseGateResultLine(line);
    unexplained = steps === null || Object.values(steps).some((s) => !s.attributable);
  };
  const r = target.stops === true ? await stoppable(opts, (signal) => target.run(args, { cwd: opts.cwd, onLine, signal })) : await target.run(args, { cwd: opts.cwd, onLine });
  const infra = (code: string, message: string): Result => {
    opts.err(`lw test: target ${name} failed as infrastructure (${code}): ${printable(message)}`);
    // Without a record, the tests may have run on the target, so lw test cannot say that none ran.
    const outcome = code === 'no-record' ? 'the run record is missing, so this run has no result' : 'no test ran';
    opts.err(`lw test: ${outcome}. To run the tests on this machine: lw test ${[...args, name === 'local' ? '--direct' : '--local'].join(' ')}`);
    return { code: 2, record: null };
  };
  if (r.kind === 'infra' && fallback && NO_DEVBOX_CODES.has(r.code)) return noDevbox(name, r, opts);
  if (r.kind === 'infra') return infra(r.code, r.message);
  let saved: RunRecord;
  try {
    // A target built by a project may skip the checks of decodeRecordLine: check before the write.
    // The record gets a local id, so a remote id never names, replaces or prunes a local record.
    const remote = parseRunRecord(r.record);
    saved = { ...remote, id: (opts.clock ?? systemClock).date().toISOString().replace(/[:.]/g, '-'), remoteId: remote.id };
    await saveRecord(opts.cwd, saved);
  } catch (err) {
    if (!(err instanceof LaunchwrightError) || err.code !== 'testing.record') throw err;
    return infra('bad-record', `the run printed a record that lw test refuses: ${err.message}`);
  }
  for (const w of saved.warnings.filter((x) => x.startsWith('devbox infra:'))) opts.out(`warning: ${w}`);
  const rerun = RERUN_STATUSES.includes(saved.status) ? '   re-run: lw test --failed' : '';
  opts.out(`lw test: ${saved.status} on target ${name}${rerun}`);
  return { code: r.code as Result['code'], record: saved, unexplained };
}

interface Flags {
  sel: Selection;
  base: string;
  repeat: number | undefined;
  seed: number | undefined;
  shard: Shard | null;
  target: string;
  /** True when a flag names the target, false when the config picks it. */
  explicit: boolean;
  /** The selection words, as paths from the root and names. */
  words: string[];
  bools: ReadonlySet<string>;
}

function flagsOf(p: TestArgs, opts: TestCommandOptions, env: Record<string, string | undefined>, cfg: TestingConfig): Flags {
  const live = p.values.get('live') ?? [];
  const bools = p.bools;
  const ci = env.CI === 'true';
  if (bools.has('record') && live.length === 0) throw new UsageError('--record needs --live <provider>');
  if (bools.has('count') && !bools.has('list')) throw new UsageError('--count needs --list');
  if (bools.has('update-golden') && ci) throw new UsageError('--update-golden is refused with CI=true. Update the golden files on your machine and commit them.');
  const root = opts.cwd;
  const { paths, names, whole } = selectionOf(p.words, root, opts.here ?? process.cwd());
  const sel: Selection = { paths, names, tiers: tiersOf(one(p, 'tier')), all: bools.has('all') || whole, ci, live };
  const shardText = one(p, 'shard');
  const place = placeOf({ local: bools.has('local'), devbox: bools.has('devbox'), direct: bools.has('direct'), target: one(p, 'target') });
  const ciBase = sectionOf<{ base?: unknown }>(opts.config, 'ci')?.base;
  return {
    sel,
    base: one(p, 'base') ?? (typeof ciBase === 'string' ? ciBase : 'main'),
    repeat: wholeNumber('repeat', one(p, 'repeat'), 1),
    seed: wholeNumber('seed', one(p, 'seed'), 1),
    shard: shardText === undefined ? null : parseShard(shardText),
    target: pickTarget({ cfg, ci, use: bools.has('gate') ? 'gate' : 'test', flag: place }),
    explicit: place !== undefined,
    words: whole ? ['.'] : [...paths, ...names],
    bools,
  };
}

/** What a run knows before it runs: the record of an early exit uses it. */
interface EarlyState {
  plan: Plan | null;
  seed: number | null;
}

interface Result {
  code: RunRecord['exitCode'];
  /** The record of a run, or null for an exit before the run. */
  record: RunRecord | null;
  /** True when the target printed a gate record with a failed step that no file explains. */
  unexplained?: boolean;
}

/**
 * The files of `--failed`: each failed, crashed or unfinished file of the newest record, complete
 * or partial, that is still in the checkout. Empty: the plan runs.
 */
function failedOf(last: RunRecord | null, root: string, out: (line: string) => void): string[] {
  const files = new Set<string>();
  for (const f of (last?.files ?? []).filter((x) => x.status !== 'pass')) {
    if (!insidePath(f.path)) out(`lw test: ${printable(f.path)} of the last record is outside the checkout; it does not run`);
    else if (existsSync(resolve(root, f.path))) files.add(f.path);
    else out(`lw test: ${f.path} ${f.status === 'unfinished' ? 'did not finish' : 'failed'} in the last record and is gone`);
  }
  out(files.size === 0 ? 'lw test: the last record has no failed or unfinished file; the plan runs' : `lw test: --failed runs the ${files.size} failed and unfinished files of the last record, and nothing else`);
  return [...files];
}

/**
 * The arguments of a target. devbox knows the failed files of its own newest record, so
 * `--failed` stays for a run that `devbox verify` takes. Any other run gets the failed files of
 * the record here, and the selection words go. With no such file, the words stay as they are.
 */
async function wordsFor(p: TestArgs, f: Flags, opts: TestCommandOptions): Promise<string[]> {
  if (p.bools.has('failed') && !(runsVerify(f.target, opts.cwd) && runnerFlags(p).length === 0)) {
    const failed = failedOf(await lastRecord(opts.cwd), opts.cwd, opts.out);
    if (failed.length > 0) return targetArgs({ ...p, bools: new Set([...p.bools].filter((name) => name !== 'failed')) }, failed);
  }
  return targetArgs(p, f.words);
}

/** A step of a devbox gate has this variable: its share of the workers. */
const DEVBOX_STEP_ENV = 'DEVBOX_WORKERS';

/**
 * True when the run starts the test runners in this process. `--direct`, a remote-style run and
 * `--list` say so. A run inside a devbox step does too, because devbox already selected that step,
 * and a second gate inside it would wait for the first. On this machine, a runner flag, a CI
 * runner and a project with no devbox client or steps file leave no other way.
 */
function startsRunners(p: TestArgs, f: Flags, opts: TestCommandOptions, env: Record<string, string | undefined>, remoteStyle: boolean): boolean {
  if (p.bools.has('direct') || remoteStyle || p.bools.has('list')) return true;
  if (!runsVerify(f.target, opts.cwd) && f.target !== 'local') return false;
  if ((env[DEVBOX_STEP_ENV] ?? '') !== '') {
    opts.out(`lw test: ${DEVBOX_STEP_ENV} is set, so this run is inside a devbox step and starts the test runners itself`);
    return true;
  }
  if (f.target !== 'local') return false;
  if (runnerFlags(p).length > 0 || (f.sel.ci && !f.explicit)) return true;
  if (runsVerify('local', opts.cwd)) return false;
  if (f.explicit) throw new UsageError('--local runs devbox verify --local, and this project has no .devbox/steps or no installed devbox client. Run lw test targets sync and install the dependencies, or run lw test --direct.');
  opts.out('lw test: no .devbox/steps or no devbox client here, so every selected test runs. lw test targets sync adds both.');
  return true;
}

/** Runs `run` with SIGTERM turned into an abort of its stop signal. */
async function stoppable<T>(opts: TestCommandOptions, run: (stop: AbortSignal) => Promise<T>): Promise<T> {
  const signals = opts.signals ?? process;
  const stop = new AbortController();
  const onStop = (): void => {
    if (stop.signal.aborted) return;
    opts.out('lw test: SIGTERM, so the run stops and its record keeps the finished files');
    stop.abort();
  };
  signals.on('SIGTERM', onStop);
  try {
    return await run(stop.signal);
  } finally {
    signals.off('SIGTERM', onStop);
  }
}

async function runTests(args: string[], opts: TestCommandOptions, planOnly: boolean, state: EarlyState): Promise<Result> {
  const env = envOf(opts);
  const remoteStyle = args.includes('--args-from-env');
  if (remoteStyle) args = [...args.filter((a) => a !== '--args-from-env'), ...argsFromEnv(env)];
  const cfg = testingConfig.parse(sectionOf(opts.config, 'testing') ?? {});
  const parsed = parseTestArgs(args);
  let f = flagsOf(parsed, opts, env, cfg);
  const warnings: string[] = [];
  while (!startsRunners(parsed, f, opts, env, remoteStyle)) {
    const words = await wordsFor(parsed, f, opts);
    const fallback = !f.explicit && f.target !== 'local';
    const r = planOnly ? await planOnTarget(f.target, words, opts, cfg, fallback) : await runOnTarget(f.target, words, opts, cfg, fallback);
    if (r === null) break;
    if (!('noDevbox' in r)) return r;
    warnings.push(r.noDevbox);
    f = { ...f, target: 'local' };
  }
  f = { ...f, target: 'local' };
  const seedEnv = { ...env, LW_TEST_SEED: f.seed !== undefined ? String(f.seed) : (env.LW_TEST_SEED ?? (cfg.seed !== undefined ? String(cfg.seed) : undefined)) };
  const seed = runSeed(seedEnv);
  state.seed = seed;
  const root = opts.cwd;
  const repo = excludeFolders(readRepo(root), cfg.exclude);
  let plan = planTests(f.sel, repo);
  const planned = plan.files.length;
  if (f.shard) plan = { ...plan, files: shardFiles(plan.files, fileWeights(root, plan.files), f.shard) };
  state.plan = plan;
  if (f.bools.has('list')) {
    if (f.bools.has('count')) opts.out(String(plan.files.length));
    else for (const file of plan.files) opts.out(file);
    return { code: 0, record: null };
  }
  if (planOnly) {
    printPlan(plan, opts.out);
    return { code: 0, record: null };
  }
  const last = await lastRecord(root);
  // Only the failed and unfinished files of the last record run, also outside the plan and with an empty plan.
  const failedFirst = f.bools.has('failed') ? failedOf(last, root, opts.out) : undefined;
  if (plan.files.length === 0 && (failedFirst ?? []).length === 0) {
    // A plan with fewer files than shards leaves a shard empty. The other shards run every file,
    // and the shard counts still add up, so the empty shard is green with no file.
    if (f.shard && planned > 0) {
      opts.out(`lw test: shard ${f.shard.index}/${f.shard.total} holds none of the ${planned} planned files; nothing to run`);
      return { code: 0, record: null };
    }
    throw new UsageError(`nothing to test: ${plan.reason}, and no planned package has a test`);
  }

  if (plan.full || [...plan.files, ...(failedFirst ?? [])].some((file) => file.endsWith('.py'))) {
    const problem = await pythonEnvProblem(root, env);
    if (problem !== null) throw new UsageError(problem);
  }

  const runnerEnv: Record<string, string> = {
    ...(env.LW_TEST_WORKERS === undefined && cfg.workers !== undefined ? { LW_TEST_WORKERS: String(cfg.workers) } : {}),
    // The guards of both runners read testing.binaries from it.
    ...(cfg.binaries.length > 0 ? { LW_TEST_BINARIES: cfg.binaries.join(',') } : {}),
    // The env guards of both runners keep these names in the worker env.
    ...(cfg.passEnv.length > 0 ? { LW_TEST_PASS_ENV: cfg.passEnv.join(',') } : {}),
  };
  const workers = opts.workers ?? workerCount({ env: { ...env, ...runnerEnv } });
  let git = { commit: 'unknown', dirty: true };
  try {
    git = await gitState(root);
    warnings.push(...(await expectLineWarnings(root, f.base)));
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    warnings.push(`git facts are missing from the record: ${err.message}`);
  }
  // Two runs of one checkout at once hold two lanes, so they never share a test database.
  const rec = await stoppable(opts, (stop) => withLane(laneDir(realpathSync(root)), (lane) => runPlan(plan, {
    root,
    seed,
    workers,
    target: f.target,
    machine: hostname(),
    git,
    runners: opts.runners ?? { vitest: vitestRunner, pytest: pytestRunner, playwright: playwrightRunner() },
    out: opts.out,
    clock: opts.clock ?? systemClock,
    services:
      opts.services ??
      ((p, r) => ensureServices(p, r, { configured: cfg.services, buckets: cfg.buckets, waitSeconds: cfg.servicesWaitSeconds, lockWaitMs: cfg.servicesLockWaitMs, env, ...(opts.loadDev ? { loadDev: opts.loadDev } : {}) })),
    // A runner without a file list would also run the files of an excluded folder.
    runAll: plan.full && f.shard === null && f.sel.tiers === null && cfg.exclude.length === 0,
    ...(failedFirst ? { failedFirst } : {}),
    ...(f.repeat !== undefined ? { repeat: f.repeat } : {}),
    stress: f.bools.has('stress') ? (opts.stress ?? busyLoops) : null,
    live: f.sel.live,
    record: f.bools.has('record'),
    updateGolden: f.bools.has('update-golden'),
    coverage: f.bools.has('coverage'),
    lastRecord: last,
    warnings,
    env: { ...runnerEnv, LW_TEST_LANE: String(lane) },
    workerCaps: cfg.workerCaps,
    stop,
  }), { callerSignals: ['SIGTERM'] }));
  for (const line of formatReport(rec).split('\n')) opts.out(line);
  return { code: rec.exitCode, record: rec };
}

/**
 * The record of an exit before the run: no file ran. `problem` is the error that stopped it. A
 * remote target reads this record from the last line, so every remote-style exit prints one.
 */
async function earlyRecord(opts: TestCommandOptions, state: EarlyState, code: 0 | 2, problem: string | null): Promise<RunRecord> {
  const started = (opts.clock ?? systemClock).date();
  const warnings = problem === null ? [] : [problem];
  let git = { commit: 'unknown', dirty: true };
  try {
    git = await gitState(opts.cwd);
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    warnings.push(`git facts are missing from the record: ${err.message}`);
  }
  let workers = opts.workers;
  if (workers === undefined) {
    try {
      workers = workerCount({ env: envOf(opts) });
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
      warnings.push(`the worker count is unknown: ${err.message}`);
      workers = { workers: 1, cpus: 1, memory: 0, cap: 16, env: null, devbox: null };
    }
  }
  return {
    id: started.toISOString().replace(/[:.]/g, '-'),
    started: started.toISOString(),
    commit: git.commit,
    dirty: git.dirty,
    seed: state.seed ?? 0,
    target: 'local',
    machine: hostname(),
    plan: state.plan ?? { reason: problem ?? 'no plan', full: false, packages: [], tiers: [], files: [] },
    workers,
    files: [],
    skips: 0,
    xfails: [],
    warnings,
    status: code === 0 ? 'green' : 'error',
    exitCode: code,
    durationMs: 0,
    runners: [],
  };
}

/** The message of an error that `lw test` reports with exit 2, or null for any other error. */
function usageProblem(err: unknown): string | null {
  if (err instanceof UsageError) return err.message;
  if (err instanceof LaunchwrightError && (err.code === 'testing.plan' || err.code === 'testing.env')) return err.message;
  return null;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const testCommand = {
  name: 'test',
  summary: 'Run the tests that a change needs through devbox verify, or start Vitest, pytest and Playwright with --direct',
  app: 'boot' as const,
  async run(args: string[], opts: TestCommandOptions): Promise<number> {
    const [first, ...rest] = args;
    if (first !== undefined && SUBCOMMANDS.includes(first)) return runSubcommand(first, rest, opts);
    const planOnly = first === 'plan';
    const words = planOnly ? rest : args;
    const remote = words.includes('--args-from-env');
    const state: EarlyState = { plan: null, seed: null };
    let result: Result;
    let problem: string | null = null;
    try {
      result = await runTests(words, opts, planOnly, state);
    } catch (err) {
      problem = usageProblem(err);
      if (problem === null) throw err;
      opts.err(`lw test: ${problem}`);
      if (err instanceof UsageError && err.context.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') for (const line of USAGE) opts.err(line);
      result = { code: 2, record: null };
    }
    if (remote) {
      const rec = result.record ?? (await earlyRecord(opts, state, result.code === 0 ? 0 : 2, problem));
      await saveRemoteRecord(opts.cwd, rec);
      opts.out(encodeRecordLine(rec));
    } else if (result.code !== 0) {
      // The caller of a remote-style run prints the record, so that run prints none.
      opts.out(gateResultLine({ test: result.unexplained ? unattributed(result.code) : testFailure(result.record, result.code) }));
    }
    return result.code;
  },
};

export default testCommand;
