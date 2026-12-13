import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Reporter, TestModule, Vitest } from 'vitest/node';
import { type FileResult, PROGRESS_FILES } from '../../services/record.mts';
import { tierOf } from '../../services/tiers.mts';
import type { WorkerReport } from '../../services/workers.mts';

/** The parts of a Vitest test case that the reporter reads. */
export interface ReportedTest {
  fullName: string;
  options: { fails?: boolean | undefined };
  meta(): { reason?: unknown };
  result(): { state: string };
}

/** The parts of a Vitest `TestSuite` that the reporter reads. */
export interface ReportedSuite {
  fullName: string;
  errors(): readonly unknown[];
  children: { allTests(): Iterable<ReportedTest> };
}

/** The parts of a Vitest `TestModule` that the reporter reads. */
export interface ReportedModule {
  moduleId: string;
  project: { name: string };
  state(): string;
  errors(): readonly unknown[];
  diagnostic(): { duration: number };
  children: { allTests(): Iterable<ReportedTest>; allSuites(): Iterable<ReportedSuite> };
}

/** A `beforeAll` hook that failed and the tests that Vitest then skipped. */
export interface HookFailure {
  /** The full name of the suite of the hook, or null for a hook at the top of the file. */
  suite: string | null;
  message: string;
  tests: string[];
}

/** The skip count and the expected failures of a run, as `pytest-summary.json` holds them. */
export interface RunSummary {
  skips: number;
  xfails: { test: string; reason: string }[];
  seed: number;
  workers: WorkerReport;
}

/** True for a file of a migrated `<pkg>:node` or `<pkg>:dom` project. */
function migrated(module: ReportedModule): boolean {
  return /:(node|dom)$/.test(module.project.name) && tierOf(module.moduleId) !== null;
}

/** The result of one test file. A file of a project outside the preset has no tier: null. */
export function fileResult(module: ReportedModule, root: string): FileResult {
  const tests = [...module.children.allTests()];
  const failures = tests.filter((t) => t.result().state === 'failed').map((t) => t.fullName);
  const failed = module.state() === 'failed' || module.errors().length > 0;
  return {
    path: relative(root, module.moduleId),
    runner: 'vitest',
    tier: migrated(module) ? tierOf(module.moduleId) : null,
    status: failures.length > 0 || skippedTests(module).length > 0 ? 'fail' : failed ? 'crash' : 'pass',
    durationMs: Math.round(module.diagnostic().duration),
    tests: tests.length,
    failures,
  };
}

export function runSummary(modules: readonly ReportedModule[], seed: number, workers: WorkerReport): RunSummary {
  const tests = modules.flatMap((m) => [...m.children.allTests()]);
  return {
    skips: tests.filter((t) => t.result().state === 'skipped').length,
    xfails: tests.filter((t) => t.options.fails && t.result().state === 'passed').map((t) => ({ test: t.fullName, reason: String(t.meta().reason ?? '') })),
    seed,
    workers,
  };
}

/**
 * The skipped and todo tests of a migrated file. A test that the `-t` name filter
 * leaves out is no skip.
 */
export function skippedTests(module: ReportedModule, namePattern?: RegExp): string[] {
  if (!migrated(module)) return [];
  return [...module.children.allTests()]
    .filter((t) => t.result().state === 'skipped' && (namePattern === undefined || namePattern.test(t.fullName) || namePattern.test(t.fullName.replaceAll(' > ', ' '))))
    .map((t) => t.fullName);
}

function firstMessage(errors: readonly unknown[]): string {
  const first = errors[0] as { message?: unknown } | undefined;
  return String(first?.message ?? first ?? 'no message').split('\n')[0] ?? '';
}

/**
 * The failed `beforeAll` hooks of a file with skipped tests. Vitest skips every test of a suite
 * whose `beforeAll` throws or times out, and keeps the error on the suite, or on the module for a
 * hook at the top of the file. A deeper suite claims its skipped tests first.
 */
export function hookFailures(module: ReportedModule, namePattern?: RegExp): HookFailure[] {
  const skipped = new Set(skippedTests(module, namePattern));
  if (skipped.size === 0) return [];
  const suites = [...module.children.allSuites()].sort((a, b) => b.fullName.length - a.fullName.length);
  const scopes = [...suites.map((s) => ({ suite: s.fullName as string | null, scope: s })), { suite: null, scope: module }];
  const failures: HookFailure[] = [];
  for (const { suite, scope } of scopes) {
    const errors = scope.errors();
    if (errors.length === 0) continue;
    const tests = [...scope.children.allTests()].map((t) => t.fullName).filter((name) => skipped.delete(name));
    if (tests.length > 0) failures.push({ suite, message: firstMessage(errors), tests });
  }
  return failures;
}

/**
 * The report line of a failed setup hook. A Vitest hook timeout reads "timed out after 120 s"; any
 * other error gives its first line.
 */
export function hookFailureMessage(path: string, failure: HookFailure): string {
  const timeout = /^Hook timed out in (\d+)ms/.exec(failure.message);
  const where = `${path}${failure.suite === null ? '' : ` ("${failure.suite}")`}`;
  const what = timeout ? `setup hook timed out after ${Number(timeout[1]) / 1000} s in ${where}` : `setup hook failed in ${where}: ${failure.message}`;
  return `${what}. ${failure.tests.length} tests did not run: ${failure.tests.map((n) => `"${n}"`).join(', ')}.`;
}

function orDash(n: number | null): string {
  return n === null ? '-' : String(n);
}

/** The worker line of the report. */
export function workerLine(r: WorkerReport): string {
  const gib = (r.memory / 1024 ** 3).toFixed(1);
  return `workers ${r.workers} (cpus ${r.cpus}, memory ${gib} GiB, cap ${r.cap}, LW_TEST_WORKERS ${orDash(r.env)}, DEVBOX_TOKENS ${orDash(r.devbox)})`;
}

/** The skip line of the report: the skip count and each expected failure with its reason. */
export function skipLine(s: RunSummary): string {
  const reasons = s.xfails.map((x) => x.reason).join('; ');
  return `skip ${s.skips}   xfail ${s.xfails.length}${reasons === '' ? '' : ` (${reasons})`}`;
}

export interface LwReporterOptions {
  root: string;
  seed: number;
  workers: WorkerReport;
  /** `LW_TEST_RECORD_DIR`: the reporter writes its files here when it is set. */
  recordDir: string | null;
}

/**
 * Prints the seed, the worker inputs and the skip line. With a record folder, it appends the
 * `FileResult` of each file to `vitest-progress.jsonl` as the file ends, and at the end writes
 * `vitest-files.json` (a `FileResult[]`) and `vitest-summary.json` (a `RunSummary`).
 */
export class LwReporter implements Reporter {
  private readonly opts: LwReporterOptions;
  private vitest: Vitest | null = null;

  constructor(opts: LwReporterOptions) {
    this.opts = opts;
  }

  onInit(vitest: Vitest): void {
    this.vitest = vitest;
    process.stdout.write(`lw test: seed ${this.opts.seed}\n${workerLine(this.opts.workers)}\n`);
  }

  /**
   * A skipped or todo test fails the run with `testing.skip`: no hook of the test file runs for it.
   * A test that Vitest skipped because a `beforeAll` hook failed fails the run with `testing.hook`
   * and the error of the hook.
   */
  onTestModuleEnd(testModule: TestModule): void {
    const module = testModule as unknown as ReportedModule;
    this.appendProgress(module);
    if (this.vitest === null) return;
    const path = relative(this.opts.root, testModule.moduleId);
    const pattern = this.vitest.config.testNamePattern;
    const hooks = hookFailures(module, pattern);
    for (const failure of hooks) {
      const error = new LaunchwrightError('testing.hook', hookFailureMessage(path, failure), { context: { file: testModule.moduleId, suite: failure.suite, tests: failure.tests } });
      this.vitest.state.catchError(error, 'Unhandled Error');
    }
    const fromHooks = new Set(hooks.flatMap((f) => f.tests));
    const skipped = skippedTests(module, pattern).filter((name) => !fromHooks.has(name));
    if (skipped.length === 0) return;
    const error = new LaunchwrightError(
      'testing.skip',
      `${path} skips ${skipped.map((n) => `"${n}"`).join(', ')}. A test never skips: fix it or delete it. Mark an expected failure with it.fails('...', { meta: { reason: 'SPEC-ID: text' } }, fn).`,
      { context: { file: testModule.moduleId, tests: skipped } },
    );
    this.vitest.state.catchError(error, 'Unhandled Error');
  }

  /** One line per write, so a stop that cuts the process leaves at most the last line partial. */
  private appendProgress(module: ReportedModule): void {
    if (this.opts.recordDir === null) return;
    mkdirSync(this.opts.recordDir, { recursive: true });
    appendFileSync(join(this.opts.recordDir, PROGRESS_FILES.vitest), `${JSON.stringify(fileResult(module, this.opts.root))}\n`);
  }

  onTestRunEnd(testModules: ReadonlyArray<TestModule>): void {
    const modules = testModules as unknown as ReportedModule[];
    const summary = runSummary(modules, this.opts.seed, this.opts.workers);
    process.stdout.write(`${skipLine(summary)}\nlw test: seed ${this.opts.seed}   repeat this order: lw test --seed ${this.opts.seed}\n`);
    if (this.opts.recordDir === null) return;
    const results = modules.map((m) => fileResult(m, this.opts.root));
    mkdirSync(this.opts.recordDir, { recursive: true });
    writeFileSync(join(this.opts.recordDir, 'vitest-files.json'), `${JSON.stringify(results, null, 2)}\n`);
    writeFileSync(join(this.opts.recordDir, 'vitest-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  }
}
