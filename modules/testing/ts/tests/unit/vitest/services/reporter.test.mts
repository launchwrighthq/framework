import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestModule } from 'vitest/node';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';
import {
  type HookFailure,
  LwReporter,
  type ReportedModule,
  type ReportedSuite,
  type ReportedTest,
  fileResult,
  hookFailureMessage,
  hookFailures,
  runSummary,
  skipLine,
  workerLine,
} from '../../../../src/vitest/services/reporter.mts';

const WORKERS = { workers: 5, cpus: 16, memory: 12 * 1024 ** 3, cap: 16 as const, env: null, devbox: 4 };

type State = 'passed' | 'failed' | 'skipped';

function reportedTest(name: string, state: State, reason?: string): ReportedTest {
  return {
    fullName: name,
    options: { fails: reason !== undefined },
    meta: () => (reason === undefined ? {} : { reason }),
    result: () => ({ state }),
  };
}

function suite(fullName: string, tests: ReportedTest[], errors: unknown[] = []): ReportedSuite {
  return {
    fullName,
    errors: () => errors,
    children: {
      *allTests() {
        yield* tests;
      },
    },
  };
}

function module(path: string, tests: ReportedTest[], errors: unknown[] = [], project = '@demo/q:node', suites: ReportedSuite[] = []): ReportedModule {
  return {
    moduleId: `/repo/${path}`,
    project: { name: project },
    state: () => (errors.length > 0 || tests.some((t) => t.result().state === 'failed') ? 'failed' : 'passed'),
    errors: () => errors,
    diagnostic: () => ({ duration: 1234.6 }),
    children: {
      *allTests() {
        yield* tests;
      },
      *allSuites() {
        yield* suites;
      },
    },
  };
}

const TIMEOUT = 'Hook timed out in 120000ms.\nIf this is a long-running hook, pass a timeout value as the last argument or configure it globally with "hookTimeout".';

describe('fileResult', () => {
  it('reports a passing file with its tier and duration', () => {
    const result = fileResult(module('modules/q/ts/tests/unit/lease.test.mts', [reportedTest('Lease > renews', 'passed')]), '/repo');
    expect(result).toEqual({
      path: 'modules/q/ts/tests/unit/lease.test.mts',
      runner: 'vitest',
      tier: 'unit',
      status: 'pass',
      durationMs: 1235,
      tests: 1,
      failures: [],
    });
  });

  it('names each failed test of a failing file', () => {
    const result = fileResult(
      module('modules/q/ts/tests/integration/w.test.mts', [reportedTest('Worker > releases a lease', 'failed'), reportedTest('Worker > renews a lease', 'passed')]),
      '/repo',
    );
    expect(result.status).toBe('fail');
    expect(result.tier).toBe('integration');
    expect(result.failures).toEqual(['Worker > releases a lease']);
  });

  it('reports a file that failed without a failed test as a crash', () => {
    const result = fileResult(module('modules/q/ts/tests/unit/x.test.mts', [], [{ message: 'import failed' }]), '/repo');
    expect(result.status).toBe('crash');
  });

  it('reports no tier for a file of a project outside the preset', () => {
    const result = fileResult(module('modules/q/tests/unit/x.test.mts', [reportedTest('x > runs', 'passed')], [], '@demo/q:own'), '/repo');
    expect(result.tier).toBeNull();
    expect(fileResult(module('cli/tests/x.test.mts', [], [], 'client (node)'), '/repo').tier).toBeNull();
  });
});

describe('runSummary', () => {
  it('counts the skips and lists each expected failure with its reason', () => {
    const summary = runSummary(
      [module('a/tests/unit/a.test.mts', [reportedTest('a > runs', 'passed'), reportedTest('a > waits', 'skipped'), reportedTest('a > loses', 'passed', 'QUEUE-7: lease lost')])],
      48213,
      WORKERS,
    );
    expect(summary).toEqual({ skips: 1, xfails: [{ test: 'a > loses', reason: 'QUEUE-7: lease lost' }], seed: 48213, workers: WORKERS });
    expect(skipLine(summary)).toBe('skip 1   xfail 1 (QUEUE-7: lease lost)');
  });
});

describe('hookFailures', () => {
  it('names the timed out hook of a suite and the tests it skipped', () => {
    const installs = [reportedTest('npm > installs every tarball', 'skipped'), reportedTest('npm > runs lw --help', 'skipped')];
    const packs = reportedTest('pack > writes package.json', 'passed');
    const failures = hookFailures(
      module('tools/tests/integration/pack.test.mts', [packs, ...installs], [], '@demo/q:node', [suite('pack', [packs]), suite('npm', installs, [{ message: TIMEOUT }])]),
    );
    expect(failures).toEqual([{ suite: 'npm', message: TIMEOUT.split('\n')[0], tests: ['npm > installs every tarball', 'npm > runs lw --help'] }]);
    expect(hookFailureMessage('tools/tests/integration/pack.test.mts', failures[0] as HookFailure)).toBe(
      'setup hook timed out after 120 s in tools/tests/integration/pack.test.mts ("npm"). 2 tests did not run: "npm > installs every tarball", "npm > runs lw --help".',
    );
  });

  it('gives the error of a failed hook at the top of the file', () => {
    const failures = hookFailures(module('a/tests/unit/a.test.mts', [reportedTest('a > runs', 'skipped')], [{ message: 'no registry here\n    at a.test.mts:4' }]));
    expect(failures).toEqual([{ suite: null, message: 'no registry here', tests: ['a > runs'] }]);
    expect(hookFailureMessage('a/tests/unit/a.test.mts', failures[0] as HookFailure)).toBe('setup hook failed in a/tests/unit/a.test.mts: no registry here. 1 tests did not run: "a > runs".');
  });

  it('leaves a skipped test outside a failed suite to testing.skip', () => {
    const waits = reportedTest('ok > waits for a fix', 'skipped');
    const runs = reportedTest('broken > runs', 'skipped');
    const failures = hookFailures(module('a/tests/unit/a.test.mts', [waits, runs], [], '@demo/q:node', [suite('ok', [waits]), suite('broken', [runs], [{ message: 'boom' }])]));
    expect(failures).toEqual([{ suite: 'broken', message: 'boom', tests: ['broken > runs'] }]);
  });
});

describe('LwReporter', () => {
  it('appends one result line to the progress file of the record folder as each file ends', async () => {
    const dir = await tmpDir();
    const reporter = new LwReporter({ root: '/repo', seed: 1, workers: WORKERS, recordDir: dir });
    reporter.onTestModuleEnd(module('a/tests/unit/a.test.mts', [reportedTest('a > runs', 'passed')]) as unknown as TestModule);
    reporter.onTestModuleEnd(module('a/tests/unit/b.test.mts', [reportedTest('b > runs', 'failed')]) as unknown as TestModule);
    const lines = (await readFile(join(dir, 'vitest-progress.jsonl'), 'utf8')).split('\n');
    expect(lines.at(-1)).toBe('');
    expect(lines.slice(0, -1).map((l) => (JSON.parse(l) as { path: string; status: string }))).toEqual([
      expect.objectContaining({ path: 'a/tests/unit/a.test.mts', status: 'pass' }),
      expect.objectContaining({ path: 'a/tests/unit/b.test.mts', status: 'fail' }),
    ]);
  });
});

describe('workerLine', () => {
  it('prints the count and each input', () => {
    expect(workerLine(WORKERS)).toBe('workers 5 (cpus 16, memory 12.0 GiB, cap 16, LW_TEST_WORKERS -, DEVBOX_TOKENS 4)');
  });
});
