import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { fakeProbe } from '../../../src/services/capabilities.mts';
import { fakeClock } from '../../../src/services/fake-clock.mts';
import type { FileResult, Plan, RunRecord } from '../../../src/services/record.mts';
import { lastRecord, pytestPasses, type Runner, type RunnerCall, type RunOptions, runnerOf, runPlan, splitByRunner } from '../../../src/services/run.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const GIB = 1024 ** 3;
const A = 'modules/a/ts/tests/unit/a.test.mts';
const B = 'modules/a/ts/tests/unit/b.test.mts';
const C = 'modules/a/ts/tests/unit/c.test.mts';
const P = 'modules/a/py/tests/unit/test_p.py';
const E = 'apps/web/tests/e2e/checkout.e2e.mts';

function plan(files: string[], over: Partial<Plan> = {}): Plan {
  return { reason: 'selection a', full: false, packages: [{ name: 'a', dir: 'modules/a', languages: ['ts', 'py'], why: 'selected' }], tiers: ['unit'], files, ...over };
}

function result(path: string, status: FileResult['status'] = 'pass'): FileResult {
  return {
    path,
    runner: runnerOf(path),
    tier: 'unit',
    status,
    durationMs: 10,
    tests: status === 'crash' ? 0 : 1,
    failures: status === 'fail' ? [`${path} > fails`] : [],
  };
}

type Name = 'vitest' | 'pytest' | 'playwright';

interface Call extends RunnerCall {
  runner: Name;
}

const RESULT_FILES: Record<Name, [string, string]> = {
  vitest: ['vitest-files.json', 'vitest-summary.json'],
  pytest: ['pytest-results.json', 'pytest-summary.json'],
  playwright: ['playwright-files.json', 'playwright-summary.json'],
};

/**
 * A runner that writes the record files the real reporter and plugin write. `status` decides each
 * file; `code` overrides the exit code; `noResults` writes nothing.
 */
function fakeRunner(
  runner: Name,
  calls: Call[],
  status: (path: string, call: RunnerCall) => FileResult['status'] = () => 'pass',
  over: { code?: number; noResults?: boolean; tail?: string[] } = {},
): Runner {
  return async (call) => {
    calls.push({ ...call, runner });
    const files = (call.files ?? []).map((f) => result(f, status(f, call)));
    const dir = call.env.LW_TEST_RECORD_DIR as string;
    if (!over.noResults) {
      await mkdir(dir, { recursive: true });
      const [results, summary] = RESULT_FILES[runner];
      await writeFile(join(dir, results), JSON.stringify(files));
      await writeFile(join(dir, summary), JSON.stringify({ skips: 0, xfails: [], seed: Number(call.env.LW_TEST_SEED), workers: null }));
    }
    const failed = files.some((f) => f.status !== 'pass');
    return { code: over.code ?? (failed ? 1 : 0), tail: over.tail ?? [] };
  };
}

async function options(root: string, calls: Call[], over: Partial<RunOptions> = {}): Promise<RunOptions> {
  return {
    root,
    seed: 4242,
    workers: { workers: 2, cpus: 3, memory: 8 * GIB, cap: 16, env: null, devbox: null },
    target: 'local',
    machine: 'box',
    git: { commit: 'abc1234', dirty: false },
    runners: { vitest: fakeRunner('vitest', calls), pytest: fakeRunner('pytest', calls) },
    out: () => undefined,
    clock: fakeClock('2026-11-11T10:00:00Z'),
    services: async () => ({}),
    ...over,
  };
}

describe('runPlan', () => {
  it('runs Vitest before pytest and writes the run record', async () => {
    const root = await tmpDir();
    const calls: Call[] = [];
    const rec = await runPlan(plan([P, A]), await options(root, calls));
    expect(calls.map((c) => [c.runner, c.files])).toEqual([
      ['vitest', [A]],
      ['pytest', [P]],
    ]);
    expect(rec).toMatchObject({ status: 'green', exitCode: 0, seed: 4242, commit: 'abc1234', target: 'local' });
    expect(rec.files.map((f) => f.path)).toEqual([A, P]);
    const saved = JSON.parse(await readFile(join(root, '.lw', 'test-runs', `${rec.id}.json`), 'utf8')) as RunRecord;
    expect(saved).toEqual(rec);
    expect(await lastRecord(root)).toEqual(rec);
  });

  it('runs every file of a full plan without a file list', async () => {
    const calls: Call[] = [];
    await runPlan(plan([A, P], { full: true }), await options(await tmpDir(), calls, { runAll: true }));
    expect(calls.map((c) => [c.runner, c.files])).toEqual([
      ['vitest', null],
      ['pytest', null],
    ]);
  });

  it('puts the failed files first and stops on red', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls, (f) => (f === B ? 'fail' : 'pass')), pytest: fakeRunner('pytest', calls) };
    const rec = await runPlan(plan([A, B, C]), await options(await tmpDir(), calls, { runners, failedFirst: [B] }));
    expect(calls.map((c) => c.files)).toEqual([[B]]);
    expect(rec).toMatchObject({ status: 'red', exitCode: 1 });
  });

  it('runs a failed file outside the plan first, also when the plan is empty', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls, (f) => (f === B ? 'fail' : 'pass')), pytest: fakeRunner('pytest', calls) };
    const outside = await runPlan(plan([A]), await options(await tmpDir(), calls, { runners, failedFirst: [B] }));
    expect(outside).toMatchObject({ status: 'red', exitCode: 1 });
    const empty = await runPlan(plan([], { reason: 'no file changed' }), await options(await tmpDir(), calls, { runners, failedFirst: [B] }));
    expect(empty).toMatchObject({ status: 'red', exitCode: 1 });
    expect(calls.map((c) => c.files)).toEqual([[B], [B]]);
  });

  it('starts the test services for a failed integration file outside the plan', async () => {
    const started: string[] = [];
    const services = async (): Promise<Record<string, string>> => (started.push('up'), {});
    const integration = 'modules/a/ts/tests/integration/db.test.mts';
    await runPlan(plan([A]), await options(await tmpDir(), [], { services, failedFirst: [integration] }));
    expect(started).toEqual(['up']);
  });

  it('runs only the failed files, and not the rest of the plan, after they pass', async () => {
    const calls: Call[] = [];
    const rec = await runPlan(plan([A, B, C]), await options(await tmpDir(), calls, { failedFirst: [B] }));
    expect(calls.map((c) => c.files)).toEqual([[B]]);
    expect(rec.files.map((f) => f.path)).toEqual([B]);
  });

  it('keeps the finished files and marks the others unfinished when the run is stopped', async () => {
    const root = await tmpDir();
    const calls: Call[] = [];
    const stop = new AbortController();
    const vitest: Runner = async (call) => {
      calls.push({ ...call, runner: 'vitest' });
      const dir = call.env.LW_TEST_RECORD_DIR as string;
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'vitest-progress.jsonl'), `${JSON.stringify(result(A))}\n${JSON.stringify(result(B, 'fail'))}\n{"path":`);
      stop.abort();
      expect(call.signal?.aborted).toBe(true);
      return { code: 143, tail: [] };
    };
    const rec = await runPlan(plan([A, B, C, P]), await options(root, calls, { runners: { vitest, pytest: fakeRunner('pytest', calls) }, stop: stop.signal }));
    expect(calls.map((c) => c.runner)).toEqual(['vitest']);
    expect(rec).toMatchObject({ status: 'stopped', exitCode: 143 });
    expect(rec.files.map((f) => [f.path, f.status])).toEqual([
      [A, 'pass'],
      [B, 'fail'],
      [C, 'unfinished'],
      [P, 'unfinished'],
    ]);
    expect(rec.files.find((f) => f.path === P)).toMatchObject({ runner: 'pytest', tier: 'unit', durationMs: 0, tests: 0, failures: [] });
    expect(await lastRecord(root)).toEqual(rec);
  });

  it('runs no runner and marks every planned file unfinished when the stop comes first', async () => {
    const calls: Call[] = [];
    const stop = new AbortController();
    stop.abort();
    const rec = await runPlan(plan([A, P]), await options(await tmpDir(), calls, { stop: stop.signal }));
    expect(calls).toEqual([]);
    expect(rec).toMatchObject({ status: 'stopped', exitCode: 143 });
    expect(rec.files.map((f) => [f.path, f.status])).toEqual([
      [A, 'unfinished'],
      [P, 'unfinished'],
    ]);
  });

  it('repeats the files with a new seed each time', async () => {
    const calls: Call[] = [];
    const rec = await runPlan(plan([A]), await options(await tmpDir(), calls, { repeat: 3 }));
    const seeds = calls.map((c) => c.env.LW_TEST_SEED);
    expect(seeds).toHaveLength(3);
    expect(new Set(seeds).size).toBe(3);
    expect(seeds[0]).toBe('4242');
    expect(rec.status).toBe('green');
  });

  it('runs busy loops on every cpu during a stress repeat', async () => {
    const events: string[] = [];
    const calls: Call[] = [];
    const stress = {
      start(count: number) {
        events.push(`start ${count}`);
        return { stop: async () => void events.push('stop') };
      },
    };
    const runners = { vitest: (async (call) => (events.push('run'), fakeRunner('vitest', calls)(call))) as Runner, pytest: fakeRunner('pytest', calls) };
    await runPlan(plan([A]), await options(await tmpDir(), calls, { repeat: 2, stress, runners }));
    expect(events).toEqual(['start 3', 'run', 'run', 'stop']);
  });

  it('stops a repeat at the first red seed and keeps that seed', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls, (_f, call) => (call.env.LW_TEST_SEED === '4242' ? 'pass' : 'fail')), pytest: fakeRunner('pytest', calls) };
    const rec = await runPlan(plan([A]), await options(await tmpDir(), calls, { repeat: 5, runners }));
    expect(calls).toHaveLength(2);
    expect(rec.seed).toBe(Number(calls[1]?.env.LW_TEST_SEED));
    expect(rec.exitCode).toBe(1);
  });

  it('exits 3 and names the file when a worker crashes', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls, (f) => (f === B ? 'crash' : 'pass')), pytest: fakeRunner('pytest', calls) };
    const rec = await runPlan(plan([A, B]), await options(await tmpDir(), calls, { runners }));
    expect(rec).toMatchObject({ status: 'crash', exitCode: 3 });
    expect(rec.files.find((f) => f.path === B)?.status).toBe('crash');
  });

  it('exits 3 when a runner stops before it writes its results', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls, () => 'pass', { code: 134, noResults: true, tail: ['Aborted'] }), pytest: fakeRunner('pytest', calls) };
    const rec = await runPlan(plan([A]), await options(await tmpDir(), calls, { runners }));
    expect(rec).toMatchObject({ status: 'crash', exitCode: 3 });
    expect(rec.warnings).toContain('vitest exited 134 before it wrote its results');
  });

  it('exits 3 and says why when a runner cannot start', async () => {
    const pytest: Runner = async () => {
      throw new LaunchwrightError('testing.process', 'cannot start uv: spawn uv ENOENT');
    };
    const rec = await runPlan(plan([P]), await options(await tmpDir(), [], { runners: { vitest: fakeRunner('vitest', []), pytest } }));
    expect(rec).toMatchObject({ status: 'crash', exitCode: 3 });
    expect(rec.warnings).toContain('pytest did not start: cannot start uv: spawn uv ENOENT');
  });

  it('saves a crash record when the Vitest entry cannot be found', async () => {
    const root = await tmpDir();
    const vitest: Runner = async () => {
      throw new LaunchwrightError('testing.runner', 'cannot resolve vitest from /repo. Add vitest to the dev dependencies and run the package install.');
    };
    const rec = await runPlan(plan([A]), await options(root, [], { runners: { vitest, pytest: fakeRunner('pytest', []) } }));
    expect(rec).toMatchObject({ status: 'crash', exitCode: 3 });
    expect(rec.warnings).toContain('vitest did not start: cannot resolve vitest from /repo. Add vitest to the dev dependencies and run the package install.');
    expect(await lastRecord(root)).toEqual(rec);
  });

  it('calls a traceback through the launchwright.testing package a crash, not a guard error', async () => {
    const calls: Call[] = [];
    const tail = ['  File "/repo/.venv/lib/launchwright.testing.plugin.py", line 40, in pytest_configure', 'ImportError: cannot import name x'];
    const runners = { vitest: fakeRunner('vitest', calls), pytest: fakeRunner('pytest', calls, () => 'pass', { code: 3, noResults: true, tail }) };
    expect(await runPlan(plan([P]), await options(await tmpDir(), calls, { runners }))).toMatchObject({ status: 'crash', exitCode: 3 });
  });

  it('exits 2 when a guard stops a runner', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls, () => 'pass', { code: 1, noResults: true, tail: ['LaunchwrightError: testing.layout: These test files lie outside a tier folder'] }), pytest: fakeRunner('pytest', calls) };
    const rec = await runPlan(plan([A]), await options(await tmpDir(), calls, { runners }));
    expect(rec).toMatchObject({ status: 'error', exitCode: 2 });
  });

  it('exits 2 when pytest refuses its arguments', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls), pytest: fakeRunner('pytest', calls, () => 'pass', { code: 4, noResults: true }) };
    expect((await runPlan(plan([P]), await options(await tmpDir(), calls, { runners }))).exitCode).toBe(2);
  });

  it('exits 2 when a test service is down', async () => {
    const calls: Call[] = [];
    const services = async (): Promise<Record<string, string>> => {
      throw new LaunchwrightError('testing.services', 'Docker is not running. Start Docker, then run lw test services up.');
    };
    const rec = await runPlan(plan([A], { tiers: ['integration'] }), await options(await tmpDir(), calls, { services }));
    expect(calls).toEqual([]);
    expect(rec).toMatchObject({ status: 'error', exitCode: 2 });
    expect(rec.warnings).toEqual(['testing.services: Docker is not running. Start Docker, then run lw test services up.']);
  });

  it('passes the service env to both runners for the integration tier', async () => {
    const calls: Call[] = [];
    const services = async (): Promise<Record<string, string>> => ({ LW_TEST_DATABASE_URL: 'postgresql://127.0.0.1:55432/lw_test' });
    await runPlan(plan([A, P], { tiers: ['integration'] }), await options(await tmpDir(), calls, { services }));
    expect(calls.map((c) => c.env.LW_TEST_DATABASE_URL)).toEqual(['postgresql://127.0.0.1:55432/lw_test', 'postgresql://127.0.0.1:55432/lw_test']);
  });

  it('keeps the last 20 records', async () => {
    const root = await tmpDir();
    const clock = fakeClock('2026-11-11T10:00:00Z');
    const ids: string[] = [];
    for (let i = 0; i < 22; i++) {
      ids.push((await runPlan(plan([A]), await options(root, [], { clock }))).id);
      await clock.advance(1000);
    }
    const left = (await readdir(join(root, '.lw', 'test-runs'))).sort();
    expect(left).toEqual(ids.slice(2).map((id) => `${id}.json`));
  });

  it('passes live, record, golden and coverage settings to both runners', async () => {
    const calls: Call[] = [];
    await runPlan(plan([A, P]), await options(await tmpDir(), calls, { live: ['stripe'], record: true, updateGolden: true, coverage: true }));
    for (const call of calls) {
      expect(call.env).toMatchObject({ LW_TEST_LIVE: 'stripe', LW_TEST_RECORD_HTTP: '1', LW_TEST_UPDATE_GOLDEN: '1' });
      expect(call.coverage).toBe(true);
    }
  });

  it('reports the worker inputs that the runner read', async () => {
    const read = { workers: 5, cpus: 16, memory: 12 * GIB, cap: 16 as const, env: null, devbox: null };
    const vitest: Runner = async (call) => {
      const dir = call.env.LW_TEST_RECORD_DIR as string;
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'vitest-files.json'), JSON.stringify([result(A)]));
      await writeFile(join(dir, 'vitest-summary.json'), JSON.stringify({ skips: 0, xfails: [], seed: 1, workers: read }));
      return { code: 0, tail: [] };
    };
    const rec = await runPlan(plan([A]), await options(await tmpDir(), [], { runners: { vitest, pytest: fakeRunner('pytest', []) } }));
    expect(rec.workers).toEqual(read);
  });

  it('gives pytest the file durations of the last record', async () => {
    const root = await tmpDir();
    const calls: Call[] = [];
    const before = await runPlan(plan([P]), await options(root, []));
    await runPlan(plan([P]), await options(root, calls, { lastRecord: before }));
    expect(calls[0]?.env.LW_TEST_DURATIONS).toBeDefined();
  });
});

/** Writes `file` under `root` with a capability call of `names`, built so that this file declares none. */
async function declare(root: string, file: string, ...names: string[]): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), `${'needs'}(${names.map((n) => `'${n}'`).join(', ')})\n`);
}

describe('host capabilities', () => {
  it('fails the run at the start and names the tests when the host lacks a capability', async () => {
    const root = await tmpDir();
    await declare(root, A, 'nft');
    await declare(root, P, 'nft', 'ip');
    const calls: Call[] = [];
    let started = 0;
    const services = async (): Promise<Record<string, string>> => (started++, {});
    const capabilities = { nft: fakeProbe('no nft on PATH'), ip: fakeProbe() };
    const rec = await runPlan(plan([A, P], { tiers: ['integration'] }), await options(root, calls, { capabilities, services }));
    expect(rec).toMatchObject({ status: 'error', exitCode: 2 });
    expect(calls).toEqual([]);
    expect(started).toBe(0);
    expect(rec.warnings).toEqual([`testing.capability.missing: The test host lacks a capability that a test needs. nft: no nft on PATH (needed by ${A}, ${P}). Run these tests on a host that has it; a test never skips.`]);
  });

  it('runs the tests when the host has each capability and tells the runners', async () => {
    const root = await tmpDir();
    await declare(root, A, 'nft');
    await declare(root, P, 'ip');
    const calls: Call[] = [];
    const rec = await runPlan(plan([A, P]), await options(root, calls, { capabilities: { nft: fakeProbe(), ip: fakeProbe() } }));
    expect(rec).toMatchObject({ status: 'green', exitCode: 0 });
    expect(calls.map((c) => [c.runner, c.env.LW_TEST_CAPABILITIES])).toEqual([
      ['vitest', 'ip,nft'],
      ['pytest', 'ip,nft'],
    ]);
  });
});

describe('splitByRunner', () => {
  it('sends Python files to pytest and the rest to Vitest', () => {
    expect(splitByRunner([A, P, B, E])).toEqual({ vitest: [A, B], pytest: [P], playwright: [E] });
  });
});

describe('worker caps', () => {
  it('runs each capped marker in a pytest pass with its cap and records each pass', async () => {
    const calls: Call[] = [];
    const workers = { workers: 6, cpus: 8, memory: 16 * GIB, cap: 16 as const, env: null, devbox: null };
    const rec = await runPlan(plan([P]), await options(await tmpDir(), calls, { workers, workerCaps: { jvm: 2 } }));
    expect(calls.map((c) => [c.runner, c.args])).toEqual([
      ['pytest', ['-m', 'jvm', '-n', '2', '--dist', 'loadfile']],
      ['pytest', ['-m', 'not (jvm)']],
    ]);
    expect(rec.runners).toEqual([
      expect.objectContaining({ runner: 'pytest', marker: 'jvm', workers: 2, exitCode: 0 }),
      expect.objectContaining({ runner: 'pytest', marker: 'not (jvm)', workers: 6, exitCode: 0 }),
    ]);
    expect(rec.status).toBe('green');
  });

  it('keeps a capped pass that selects no test green', async () => {
    const calls: Call[] = [];
    const none = fakeRunner('pytest', calls, () => 'pass', { code: 5 });
    const pytest: Runner = async (call) => (call.args?.[1] === 'jvm' ? none({ ...call, files: [] }) : fakeRunner('pytest', calls)(call));
    const rec = await runPlan(plan([P]), await options(await tmpDir(), calls, { runners: { vitest: fakeRunner('vitest', calls), pytest }, workerCaps: { jvm: 2 } }));
    expect(rec).toMatchObject({ status: 'green', exitCode: 0 });
    expect(calls).toHaveLength(2);
  });

  it('runs one capped worker in the pytest process and names every marker in the rest pass', () => {
    expect(pytestPasses({ jvm: 4, browser: 1 }, 3)).toEqual([
      { marker: 'browser', workers: 1, args: ['-m', 'browser', '-n', '0'] },
      { marker: 'jvm', workers: 3, args: ['-m', 'jvm', '-n', '3', '--dist', 'loadfile'] },
      { marker: 'not (browser or jvm)', workers: 3, args: ['-m', 'not (browser or jvm)'] },
    ]);
    expect(pytestPasses({}, 3)).toEqual([{ marker: null, workers: 3, args: [] }]);
  });
});

describe('the e2e tier', () => {
  it('runs the e2e files with Playwright after Vitest and records them', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls), pytest: fakeRunner('pytest', calls), playwright: fakeRunner('playwright', calls) };
    const rec = await runPlan(plan([E, A], { tiers: ['unit', 'e2e'] }), await options(await tmpDir(), calls, { runners }));
    expect(calls.map((c) => [c.runner, c.files])).toEqual([
      ['vitest', [A]],
      ['playwright', [E]],
    ]);
    expect(rec.files.find((f) => f.path === E)).toMatchObject({ runner: 'playwright', status: 'pass' });
    expect(rec.status).toBe('green');
  });

  it('gives Playwright its files in a full plan', async () => {
    const calls: Call[] = [];
    const runners = { vitest: fakeRunner('vitest', calls), pytest: fakeRunner('pytest', calls), playwright: fakeRunner('playwright', calls) };
    await runPlan(plan([A, E], { full: true }), await options(await tmpDir(), calls, { runners, runAll: true }));
    expect(calls.map((c) => [c.runner, c.files])).toEqual([
      ['vitest', null],
      ['playwright', [E]],
    ]);
  });

  it('exits 2 with testing.e2e.config when a package has no Playwright config', async () => {
    const playwright: Runner = async () => {
      throw new LaunchwrightError('testing.e2e.config', 'apps/web holds e2e tests and no Playwright config.');
    };
    const rec = await runPlan(plan([E]), await options(await tmpDir(), [], { runners: { vitest: fakeRunner('vitest', []), pytest: fakeRunner('pytest', []), playwright } }));
    expect(rec).toMatchObject({ status: 'error', exitCode: 2 });
    expect(rec.warnings).toContain('testing.e2e.config: apps/web holds e2e tests and no Playwright config.');
  });
});
