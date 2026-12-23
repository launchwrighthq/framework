import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { databaseNames } from '@launchwrighthq/db/testing';
import { describe, expect, it } from 'vitest';
import testCommand, { type TestCommandOptions } from '../../../src/commands/test.command.mts';
import { testingConfig } from '../../../src/config.mts';
import { fakeClock } from '../../../src/services/fake-clock.mts';
import { GATE_RESULT_PREFIX } from '../../../src/services/gate-result.mts';
import type { FileResult } from '../../../src/services/record.mts';
import { decodeRecordLine, encodeRecordLine, RECORD_LINE_PREFIX } from '../../../src/services/report.mts';
import { REMOTE_RECORD_FILE, type Runner, type RunnerCall } from '../../../src/services/run.mts';
import type { DevApi } from '../../../src/services/test-services.mts';
import { targetManager } from '../../../src/services/targets.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';
import { scenarioRecord } from '../../../src/testing/contract.mts';
import { scriptedExec } from '../../support/scripted-exec.mts';

const run = promisify(execFile);
const GIB = 1024 ** 3;

async function git(root: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-c', 'user.email=lw@example.com', '-c', 'user.name=lw', '-c', 'commit.gpgsign=false', ...args], { cwd: root });
  return stdout;
}

async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

const UNIT = "import { expect, it } from 'vitest';\nit('adds two numbers here', () => {\n  expect(1 + 1).toBe(2);\n});\n";

/** A workspace with kernel, cache, queue (TS and Python), ui, notes (no tests) and an app that needs queue. */
async function workspace(opts: { guards?: boolean } = {}): Promise<string> {
  const root = await tmpDir();
  await put(root, {
    'pnpm-workspace.yaml': 'packages:\n  - modules/*/ts\n  - apps/*\n',
    'pyproject.toml': '[tool.uv.workspace]\nmembers = ["modules/*/py"]\n',
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'modules/kernel/module.toml': 'name = "kernel"\n',
    'modules/kernel/ts/package.json': '{ "name": "@x/kernel" }\n',
    'modules/kernel/ts/src/index.mts': 'export const k = 1;\n',
    'modules/kernel/ts/tests/unit/index.test.mts': UNIT,
    'modules/cache/module.toml': 'name = "cache"\nrequires = ["kernel"]\n',
    'modules/cache/ts/package.json': '{ "name": "@x/cache" }\n',
    'modules/cache/ts/src/services/keys.mts': 'export const keys = 1;\n',
    'modules/cache/ts/tests/unit/services/keys.test.mts': UNIT,
    'modules/queue/module.toml': 'name = "queue"\nrequires = ["kernel", "cache"]\n',
    'modules/queue/ts/package.json': '{ "name": "@x/queue" }\n',
    'modules/queue/ts/tests/unit/lease.test.mts': UNIT,
    'modules/queue/py/pyproject.toml': '[project]\nname = "x-queue"\n',
    'modules/queue/py/tests/unit/test_lease.py': 'def test_adds_two_numbers():\n    assert 1 + 1 == 2\n',
    'modules/ui/module.toml': 'name = "ui"\n',
    'modules/ui/ts/package.json': '{ "name": "@x/ui" }\n',
    'modules/ui/ts/tests/unit/button.dom.test.tsx': UNIT,
    'modules/notes/module.toml': 'name = "notes"\n',
    'modules/notes/ts/package.json': '{ "name": "@x/notes" }\n',
    'modules/notes/ts/src/index.mts': 'export const n = 1;\n',
    'modules/stripe/module.toml': 'name = "stripe"\n',
    'modules/stripe/ts/package.json': '{ "name": "@x/stripe" }\n',
    'modules/stripe/ts/tests/live/refund.test.mts': "import { live } from '@x/testing';\nlive('stripe')('refunds', () => {});\n",
    'modules/stripe/ts/tests/live/other.test.mts': "import { live } from '@x/testing';\nlive('paypal')('pays', () => {});\n",
    'apps/web/package.json': '{ "name": "@x/web", "dependencies": { "@x/queue": "workspace:*" } }\n',
    'apps/web/tests/unit/page.test.mts': UNIT,
    ...(opts.guards === false ? {} : { 'modules/cache/ts/tests/guards/anatomy.test.mts': UNIT }),
  });
  await git(root, 'init', '-q', '-b', 'main');
  await git(root, 'add', '.');
  await git(root, 'commit', '-q', '-m', 'base');
  await git(root, 'checkout', '-q', '-b', 'feature');
  return root;
}

interface Io {
  lines: string[];
  errors: string[];
  calls: (RunnerCall & { runner: string })[];
  opts: TestCommandOptions;
}

function fakeRunner(name: 'vitest' | 'pytest', calls: Io['calls'], fail: Set<string>): Runner {
  return async (call) => {
    calls.push({ ...call, runner: name });
    const files: FileResult[] = (call.files ?? []).map((path) => ({
      path,
      runner: name,
      tier: 'unit',
      status: fail.has(path) ? 'fail' : 'pass',
      durationMs: 5,
      tests: 1,
      failures: fail.has(path) ? [`${path} > fails`] : [],
    }));
    const dir = call.env.LW_TEST_RECORD_DIR as string;
    await mkdir(dir, { recursive: true });
    const [results, summary] = name === 'vitest' ? ['vitest-files.json', 'vitest-summary.json'] : ['pytest-results.json', 'pytest-summary.json'];
    await writeFile(join(dir, results), JSON.stringify(files));
    await writeFile(join(dir, summary), JSON.stringify({ skips: 0, xfails: [] }));
    return { code: files.some((f) => f.status === 'fail') ? 1 : 0, tail: [] };
  };
}

/** A runner for a full run: with no file list it reports `all`, and fails the files in `fail`. */
function listRunner(name: 'vitest' | 'pytest', t: Io, all: string[], fail: Set<string>): Runner {
  return async (call) => fakeRunner(name, t.calls, fail)({ ...call, files: call.files ?? all });
}

function io(root: string, over: Partial<TestCommandOptions> = {}, fail = new Set<string>()): Io {
  const lines: string[] = [];
  const errors: string[] = [];
  const calls: Io['calls'] = [];
  return {
    lines,
    errors,
    calls,
    opts: {
      cwd: root,
      here: root,
      out: (l) => lines.push(l),
      err: (l) => errors.push(l),
      config: {},
      env: {},
      runners: { vitest: fakeRunner('vitest', calls, fail), pytest: fakeRunner('pytest', calls, fail) },
      services: async () => ({}),
      workers: { workers: 2, cpus: 3, memory: 8 * GIB, cap: 16, env: null, devbox: null },
      clock: fakeClock('2026-11-11T10:00:00Z'),
      ...over,
    },
  };
}

/** A run in a workspace with a steps file and a scripted devbox client, whose gate is green. */
async function selector(said = ['devbox: green (0 steps: 0 ran, 0 carried)'], over: { config?: Record<string, unknown>; unreachable?: boolean } = {}): Promise<Io & { exec: ReturnType<typeof scriptedExec> }> {
  const root = await workspace();
  const steps = ['kernel', 'cache', 'queue', 'ui'].map((m) => `ts:${m} runner=vitest dir=modules/${m}/ts/ -- vitest run`);
  await put(root, { 'node_modules/.bin/devbox': '', '.devbox/steps': `${[...steps, 'py:queue runner=pytest dir=modules/queue/py/ -- pytest', 'lint -- eslint'].join('\n')}\n` });
  const green = JSON.stringify({ run: 'r1', at: null, client: '4.15.0', branch: 'main', commit: 'abc1234', target: 'lan1', scope: 'full', complete: true, steps: [] });
  const answers: Record<string, string[]> = { version: ['devbox 4.15.0', 'protocol 4'], result: [green], run: [encodeRecordLine(scenarioRecord('green'))] };
  const exec = scriptedExec((_cmd, args) => (over.unreachable === true && args[1] === 'verify' && !args.includes('--local') ? { lines: ['no answer'], code: 67 } : { lines: answers[args[1] ?? ''] ?? said }));
  const config = over.config ?? {};
  const t = io(root, { config, targets: targetManager(testingConfig.parse(config.testing ?? {}), { exec }) });
  return { ...t, exec };
}

/** The arguments of each `devbox verify` call. */
function verifyCalls(t: { exec: ReturnType<typeof scriptedExec> }): string[][] {
  return t.exec.calls.map((c) => c.args.slice(1)).filter((args) => args[0] === 'verify');
}

/** The result records in `lines`: the JSON of each `verify: failures` line. */
function recordsOf(lines: string[]): unknown[] {
  return lines.filter((l) => l.startsWith(GATE_RESULT_PREFIX)).map((l) => JSON.parse(l.slice(GATE_RESULT_PREFIX.length)) as unknown);
}

describe('lw test plan', () => {
  it('prints the plan of a direct run: every test, or the selection', async () => {
    const root = await workspace();
    const all = io(root);
    expect(await testCommand.run(['plan', '--direct'], all.opts)).toBe(0);
    expect(all.lines[0]).toBe('lw test plan: full: no selection');
    const some = io(root);
    expect(await testCommand.run(['plan', '--direct', 'cache'], some.opts)).toBe(0);
    expect(some.lines).toEqual(['lw test plan: selection cache', '  cache      selected', 'tiers: unit, guards', 'files: 2 (vitest 2, pytest 0)']);
  });

  it('prints the plan of devbox verify --local with a client and a steps file', async () => {
    const t = await selector(['--file modules/a: named']);
    expect(await testCommand.run(['plan', 'queue'], t.opts)).toBe(0);
    expect(t.exec.calls.at(-1)?.args.slice(1)).toEqual(['verify', '--local', '--plan', '--step', 'ts:queue', '--step', 'py:queue']);
    expect(t.lines).toEqual(['--file modules/a: named']);
  });
});

describe('lw test through devbox verify', () => {
  it('runs devbox verify --local by default when the project has a client and a steps file', async () => {
    const t = await selector();
    expect(await testCommand.run([], t.opts)).toBe(0);
    expect(verifyCalls(t)).toEqual([['verify', '--local']]);
    expect(t.calls).toEqual([]);
  });

  it('gives --local and --devbox the same selection words', async () => {
    const keys = 'modules/cache/ts/tests/unit/services/keys.test.mts';
    for (const [args, words] of [
      [['queue'], ['--step', 'ts:queue', '--step', 'py:queue']],
      [[keys], ['--file', keys]],
      [['--failed'], ['--failed']],
      [['--all'], []],
    ] as const) {
      const local = await selector();
      expect(await testCommand.run([...args, '--local'], local.opts)).toBe(0);
      const devbox = await selector();
      expect(await testCommand.run([...args, '--devbox'], devbox.opts)).toBe(0);
      expect(verifyCalls(local)).toEqual([['verify', '--local', ...words]]);
      expect(verifyCalls(devbox)).toEqual([['verify', ...words]]);
    }
  });

  it('resolves a path from the folder lw ran in', async () => {
    const t = await selector();
    expect(await testCommand.run(['.'], { ...t.opts, here: join(t.opts.cwd, 'modules/queue/ts') })).toBe(0);
    expect(verifyCalls(t)).toEqual([['verify', '--local', '--step', 'ts:queue']]);
  });

  it('starts the runners itself with --direct, inside a devbox step, with CI=true and for a runner flag', async () => {
    for (const [args, env] of [
      [['--direct'], {}],
      [[], { DEVBOX_WORKERS: '2' }],
      [['--devbox'], { DEVBOX_WORKERS: '2' }],
      [[], { CI: 'true' }],
      [['cache', '--tier', 'unit'], {}],
    ] as const) {
      const t = await selector();
      expect(await testCommand.run([...args], { ...t.opts, env }), t.errors.join('\n')).toBe(0);
      expect(t.exec.calls, JSON.stringify([args, env])).toEqual([]);
      expect(t.calls.length).toBeGreaterThan(0);
    }
  });

  it('starts the runners and says why when the config names local and the project has no client', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['cache'], t.opts)).toBe(0);
    expect(t.lines[0]).toBe('lw test: no .devbox/steps or no devbox client here, so every selected test runs. lw test targets sync adds both.');
    expect(t.calls.length).toBeGreaterThan(0);
  });

  it('refuses --local without a client, two places, and --target for a place with a flag', async () => {
    const root = await workspace();
    const problem = async (args: string[]): Promise<string | undefined> => {
      const t = io(root);
      expect(await testCommand.run(args, t.opts)).toBe(2);
      expect(t.calls).toEqual([]);
      return t.errors[0];
    };
    expect(await problem(['--local'])).toMatch(/^lw test: --local runs devbox verify --local, and this project has no \.devbox\/steps or no installed devbox client\./);
    expect(await problem(['--local', '--devbox'])).toBe('lw test: --local and --devbox name two places; give one');
    expect(await problem(['--target', 'local'])).toBe('lw test: write --local, not --target local');
    expect(await problem(['--target', 'devbox-ssh'])).toBe('lw test: write --devbox, not --target devbox-ssh');
  });

  it('moves to devbox verify --local when the devbox host of the config does not answer', async () => {
    const t = await selector(undefined, { config: { testing: { targets: { default: 'devbox-ssh' } } }, unreachable: true });
    expect(await testCommand.run(['queue'], t.opts)).toBe(0);
    expect(verifyCalls(t)).toEqual([['verify', '--step', 'ts:queue', '--step', 'py:queue'], ['verify', '--local', '--step', 'ts:queue', '--step', 'py:queue']]);
    expect(t.lines).toContain('lw test: target devbox-ssh found no devbox, so the tests run on this machine. --devbox makes this an error.');
  });
});

describe('lw test lanes', () => {
  it('gives two runs of one checkout at once two lanes and two worker databases', async () => {
    const root = await workspace();
    const lanes: string[] = [];
    let open: () => void = () => undefined;
    const both = new Promise<void>((resolve) => (open = resolve));
    const waiting = (inner: Runner): Runner => async (call) => {
      lanes.push(call.env.LW_TEST_LANE as string);
      if (lanes.length === 2) open();
      await both;
      return inner(call);
    };
    const a = io(root);
    const b = io(root, { clock: fakeClock('2026-11-11T10:00:01Z') });
    for (const t of [a, b]) t.opts.runners = { vitest: waiting(fakeRunner('vitest', t.calls, new Set())), pytest: fakeRunner('pytest', t.calls, new Set()) };
    expect(await Promise.all([testCommand.run(['kernel'], a.opts), testCommand.run(['kernel'], b.opts)])).toEqual([0, 0]);
    expect([...lanes].sort()).toEqual(['0', '1']);
    const worker = (lane: string): string => databaseNames(realpathSync(root), 'abcd1234', 'dev', Number(lane)).worker(1);
    expect(worker(lanes[0]!)).not.toBe(worker(lanes[1]!));
    expect(readdirSync(join(root, '.lw', 'lanes'))).toEqual([]);
  });
});

describe('lw test', () => {
  it('exits 2 when the project has no test', async () => {
    const root = await tmpDir();
    await put(root, { 'package.json': '{ "name": "empty" }\n' });
    const empty = io(root);
    expect(await testCommand.run(['--direct'], empty.opts)).toBe(2);
    expect(empty.errors).toEqual(['lw test: nothing to test: full: no selection, and no planned package has a test']);
  });

  it('refuses a selection with no tests', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['ui', '--tier', 'integration'], t.opts)).toBe(2);
    expect(t.errors[0]).toMatch(/^lw test: the selection ui --tier integration has no tests/);
    expect(t.calls).toEqual([]);
  });

  it('runs a package from its own folder with lw test .', async () => {
    const root = await workspace();
    const t = io(root, { here: join(root, 'modules/queue/ts') });
    expect(await testCommand.run(['.'], t.opts)).toBe(0);
    expect(t.calls.map((c) => [c.runner, c.files])).toEqual([
      ['vitest', ['modules/queue/ts/tests/unit/lease.test.mts', 'modules/cache/ts/tests/guards/anatomy.test.mts']],
      ['pytest', ['modules/queue/py/tests/unit/test_lease.py']],
    ]);
    expect(t.lines.at(-1)).toBe('lw test: green in 0.0s');
  });

  it('runs every file without a file list for --all', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['--all'], t.opts)).toBe(0);
    expect(t.calls.map((c) => [c.runner, c.files])).toEqual([
      ['vitest', null],
      ['pytest', null],
    ]);
  });

  it('plans the full suite with CI=true', async () => {
    const t = io(await workspace(), { env: { CI: 'true' } });
    expect(await testCommand.run([], t.opts)).toBe(0);
    expect(t.lines[0]).toMatch(/^lw test: full: CI=true; plan 7 packages; seed \d+$/);
  });

  it('exits 1 on a failed test and reruns only the failed file with --failed', async () => {
    const root = await workspace();
    const red = io(root, {}, new Set(['modules/cache/ts/tests/unit/services/keys.test.mts']));
    expect(await testCommand.run(['cache', 'queue'], red.opts)).toBe(1);
    expect(red.lines.at(-2)).toBe('lw test: red in 0.0s   re-run: lw test --failed');

    const again = io(root, { clock: fakeClock('2026-11-11T11:00:00Z') });
    expect(await testCommand.run(['cache', 'queue', '--failed'], again.opts)).toBe(0);
    expect(again.calls.map((c) => c.files)).toEqual([['modules/cache/ts/tests/unit/services/keys.test.mts']]);
  });

  it('keeps the finished files of a run that SIGTERM stops, exits 143, and reruns the failed and unfinished files with --failed', async () => {
    const root = await workspace();
    const keys = 'modules/cache/ts/tests/unit/services/keys.test.mts';
    const lease = 'modules/queue/ts/tests/unit/lease.test.mts';
    const unfinished = ['modules/cache/ts/tests/guards/anatomy.test.mts', 'modules/queue/py/tests/unit/test_lease.py'];
    const signals = new EventEmitter();
    const line = (path: string, status: FileResult['status']): string => `${JSON.stringify({ path, runner: 'vitest', tier: 'unit', status, durationMs: 5, tests: 1, failures: status === 'fail' ? ['fails'] : [] })}\n`;
    const stopped = io(root, { signals });
    const vitest: Runner = async (call) => {
      stopped.calls.push({ ...call, runner: 'vitest' });
      const dir = call.env.LW_TEST_RECORD_DIR as string;
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'vitest-progress.jsonl'), line(keys, 'fail') + line(lease, 'pass'));
      signals.emit('SIGTERM');
      return { code: 143, tail: [] };
    };
    expect(await testCommand.run(['cache', 'queue'], { ...stopped.opts, runners: { vitest, pytest: fakeRunner('pytest', stopped.calls, new Set()) } })).toBe(143);
    expect(stopped.calls.map((c) => c.runner)).toEqual(['vitest']);
    expect(stopped.lines).toContain('lw test: SIGTERM, so the run stops and its record keeps the finished files');
    expect(recordsOf(stopped.lines)).toEqual([{ test: { code: 143, attributable: false, failedFiles: [keys], unfinishedFiles: unfinished } }]);
    expect(signals.listenerCount('SIGTERM')).toBe(0);

    const again = io(root, { clock: fakeClock('2026-11-11T11:00:00Z') });
    expect(await testCommand.run(['--failed'], again.opts)).toBe(0);
    expect(again.calls.flatMap((c) => c.files ?? []).sort()).toEqual([keys, ...unfinished].sort());
  });

  it('gives a run through devbox run the failed files of the local record for --failed', async () => {
    const root = await workspace();
    const keys = 'modules/cache/ts/tests/unit/services/keys.test.mts';
    const red = io(root, {}, new Set([keys]));
    expect(await testCommand.run(['cache'], red.opts)).toBe(1);

    await put(root, { 'node_modules/.bin/devbox': '' });
    const answers: Record<string, string[]> = { version: ['devbox 4.15.0', 'protocol 4'], run: [encodeRecordLine(scenarioRecord('green'))] };
    const exec = scriptedExec((_cmd, args) => ({ lines: answers[args[1] ?? ''] ?? [] }));
    const t = io(root, { targets: targetManager(testingConfig.parse({}), { exec }), clock: fakeClock('2026-11-11T11:00:00Z') });
    expect(await testCommand.run(['--failed', '--repeat', '20', '--target', 'devbox-runpod'], t.opts)).toBe(0);
    const script = exec.calls.find((c) => c.args[1] === 'run')?.args.at(-1) ?? '';
    expect(script).toContain(JSON.stringify([keys, '--repeat', '20']));
    expect(script).not.toContain('--failed');
  });

  it('prints the result record with the failed files last on a red run, and none on a green run', async () => {
    const root = await workspace();
    const failed = ['modules/queue/ts/tests/unit/lease.test.mts', 'modules/cache/ts/tests/unit/services/keys.test.mts'];
    const red = io(root, {}, new Set(failed));
    expect(await testCommand.run(['cache', 'queue'], red.opts)).toBe(1);
    expect(recordsOf(red.lines)).toEqual([{ test: { code: 1, attributable: true, failedFiles: [...failed].sort() } }]);
    expect(red.lines.at(-1)?.startsWith(GATE_RESULT_PREFIX)).toBe(true);

    const green = io(root, { clock: fakeClock('2026-11-11T11:00:00Z') });
    expect(await testCommand.run(['cache', 'queue'], green.opts)).toBe(0);
    expect(recordsOf(green.lines)).toEqual([]);
  });

  it('prints a result record that names no file when the run fails before a test runs', async () => {
    const infra = { code: 'unreachable', message: 'devbox verify exited 67: devbox verify: devbox is unreachable.' };
    const down = io(await workspace(), { config: { testing: { targets: { fake: { infra } } } } });
    expect(await testCommand.run(['--all', '--target', 'fake'], down.opts)).toBe(2);
    expect(recordsOf(down.lines)).toEqual([{ test: { code: 2, attributable: false, failedFiles: [] } }]);

    const usage = io(await workspace());
    expect(await testCommand.run(['notes'], usage.opts)).toBe(2);
    expect(recordsOf(usage.lines)).toEqual([{ test: { code: 2, attributable: false, failedFiles: [] } }]);
  });

  it('prints one result record for a red run on a target that prints a record of its own', async () => {
    const root = await workspace();
    const record = { ...scenarioRecord('red'), id: 'remote-run' };
    const failed = record.files.filter((f) => f.status !== 'pass').map((f) => f.path).sort();
    const output = [`${GATE_RESULT_PREFIX}${JSON.stringify({ 'ts:cache': { code: 1, attributable: true, failedFiles: failed } })}`];
    const t = io(root, { config: { testing: { targets: { fake: { code: 1, output, record } } } } });
    expect(await testCommand.run(['cache', '--target', 'fake'], t.opts)).toBe(1);
    expect(recordsOf(t.lines)).toEqual([{ test: { code: 1, attributable: true, failedFiles: failed } }]);
  });

  it('names no file when the target record holds a failed step that no file explains', async () => {
    const root = await workspace();
    const record = { ...scenarioRecord('red'), id: 'remote-run' };
    const output = [`${GATE_RESULT_PREFIX}${JSON.stringify({ lint: { code: 1, attributable: false, failedFiles: [] } })}`];
    const t = io(root, { config: { testing: { targets: { fake: { code: 1, output, record } } } } });
    expect(await testCommand.run(['cache', '--target', 'fake'], t.opts)).toBe(1);
    expect(recordsOf(t.lines)).toEqual([{ test: { code: 1, attributable: false, failedFiles: [] } }]);
  });

  it('prints no result record on a remote-style run, whose caller prints it', async () => {
    const root = await workspace();
    const t = io(root, { env: { LW_TEST_ARGS: JSON.stringify(['cache']) } }, new Set(['modules/cache/ts/tests/unit/services/keys.test.mts']));
    expect(await testCommand.run(['--args-from-env'], t.opts)).toBe(1);
    expect(recordsOf(t.lines)).toEqual([]);
    expect(t.lines.at(-1)?.startsWith(RECORD_LINE_PREFIX)).toBe(true);
  });

  it('uses the seed of --seed, then LW_TEST_SEED, then the config', async () => {
    const root = await workspace();
    const flag = io(root, { env: { LW_TEST_SEED: '7' }, config: { testing: { seed: 9 } } });
    await testCommand.run(['cache', '--seed', '5'], flag.opts);
    const env = io(root, { env: { LW_TEST_SEED: '7' }, config: { testing: { seed: 9 } } });
    await testCommand.run(['cache'], env.opts);
    const config = io(root, { config: { testing: { seed: 9 } } });
    await testCommand.run(['cache'], config.opts);
    expect([flag, env, config].map((t) => t.calls[0]?.env.LW_TEST_SEED)).toEqual(['5', '7', '9']);
  });

  it('covers the --list --count total once with --shard 1/4 to 4/4', async () => {
    const root = await workspace();
    const count = async (args: string[]): Promise<number> => {
      const t = io(root);
      expect(await testCommand.run(args, t.opts)).toBe(0);
      return Number(t.lines.at(-1));
    };
    const total = await count(['--all', '--list', '--count']);
    expect(total).toBe(7);
    const shards = await Promise.all([1, 2, 3, 4].map((i) => count(['--all', '--list', '--count', '--shard', `${i}/4`])));
    expect(shards.reduce((a, b) => a + b, 0)).toBe(total);

    const lists = await Promise.all(
      [1, 2, 3, 4].map(async (i) => {
        const t = io(root);
        await testCommand.run(['--all', '--list', '--shard', `${i}/4`], t.opts);
        return t.lines;
      }),
    );
    expect(new Set(lists.flat()).size).toBe(total);
  });

  it('runs one shard of the plan', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['--all', '--shard', '1/4'], t.opts)).toBe(0);
    expect(t.calls.every((c) => c.files !== null)).toBe(true);
  });

  it('exits 0 with a green record for an empty shard of a non-empty plan', async () => {
    const root = await workspace();
    const keys = 'modules/cache/ts/tests/unit/services/keys.test.mts';
    const listed = io(root);
    await testCommand.run([keys, '--list', '--count'], listed.opts);
    const planned = Number(listed.lines[0]);
    expect(planned).toBeLessThan(4);
    const records = [];
    for (const i of [1, 2, 3, 4]) {
      const t = io(root, { env: { LW_TEST_ARGS: JSON.stringify([keys, '--shard', `${i}/4`]) } });
      expect(await testCommand.run(['--args-from-env'], t.opts)).toBe(0);
      records.push(decodeRecordLine(t.lines.at(-1) as string));
    }
    expect(records.map((r) => r?.status)).toEqual(['green', 'green', 'green', 'green']);
    expect(records.filter((r) => r?.plan.files.length === 0).length).toBe(4 - planned);
    expect(records.reduce((sum, r) => sum + (r?.plan.files.length ?? 0), 0)).toBe(planned);
  });

  it('reads its arguments from LW_TEST_ARGS and prints the record line last', async () => {
    const root = await workspace();
    const t = io(root, { env: { LW_TEST_ARGS: JSON.stringify(['cache', '--seed', '11']) } });
    expect(await testCommand.run(['--args-from-env'], t.opts)).toBe(0);
    const last = t.lines.at(-1) as string;
    expect(last.startsWith(RECORD_LINE_PREFIX)).toBe(true);
    const rec = decodeRecordLine(last);
    expect(rec).toMatchObject({ seed: 11, exitCode: 0, plan: { reason: 'selection cache' } });
  });

  it('writes the record of a remote-style run to the remote record file', async () => {
    const root = await workspace();
    const t = io(root, { env: { LW_TEST_ARGS: JSON.stringify(['--nope']) } });
    expect(await testCommand.run(['--args-from-env'], t.opts)).toBe(2);
    const file = JSON.parse(await readFile(join(root, REMOTE_RECORD_FILE), 'utf8')) as unknown;
    expect(file).toEqual(decodeRecordLine(t.lines.at(-1) as string));
    expect(file).toMatchObject({ status: 'error', exitCode: 2, warnings: [expect.stringMatching(/^Unknown option '--nope'\./)] });
  });

  it('refuses LW_TEST_ARGS that is no JSON list of words', async () => {
    const t = io(await workspace(), { env: { LW_TEST_ARGS: 'cache --seed' } });
    expect(await testCommand.run(['--args-from-env'], t.opts)).toBe(2);
    expect(t.errors[0]).toBe('lw test: LW_TEST_ARGS must be a JSON list of strings, for example ["cache","--seed","11"]');
    expect(decodeRecordLine(t.lines.at(-1) as string)).toMatchObject({ status: 'error', exitCode: 2 });
  });

  it('prints an error record line last for a usage error and a plan error of a remote-style run', async () => {
    const root = await workspace();
    const usage = io(root, { env: { LW_TEST_ARGS: JSON.stringify(['--nope']) } });
    expect(await testCommand.run(['--args-from-env'], usage.opts)).toBe(2);
    expect(decodeRecordLine(usage.lines.at(-1) as string)).toMatchObject({ status: 'error', exitCode: 2, files: [], warnings: [expect.stringMatching(/^Unknown option '--nope'\./)] });

    const plan = io(root, { env: { LW_TEST_ARGS: JSON.stringify(['ui', '--tier', 'integration']) } });
    expect(await testCommand.run(['--args-from-env'], plan.opts)).toBe(2);
    const rec = decodeRecordLine(plan.lines.at(-1) as string);
    expect(rec).toMatchObject({ status: 'error', exitCode: 2 });
    expect(rec?.warnings[0]).toMatch(/^the selection ui --tier integration has no tests/);
    expect(plan.calls).toEqual([]);
  });

  it('prints the record line after the list of a remote-style --list run', async () => {
    const t = io(await workspace(), { env: { LW_TEST_ARGS: JSON.stringify(['--all', '--list', '--count']) } });
    expect(await testCommand.run(['--args-from-env'], t.opts)).toBe(0);
    expect(t.lines[0]).toBe('7');
    expect(decodeRecordLine(t.lines.at(-1) as string)).toMatchObject({ status: 'green', exitCode: 0, plan: { full: true } });
    expect(t.lines).toHaveLength(2);
  });

  it('reruns the failed file of the last full run with --failed', async () => {
    const root = await workspace();
    const keys = 'modules/cache/ts/tests/unit/services/keys.test.mts';
    const red = io(root, {}, new Set([keys]));
    expect(await testCommand.run(['--all'], { ...red.opts, runners: { vitest: listRunner('vitest', red, [keys, 'modules/queue/ts/tests/unit/lease.test.mts'], new Set([keys])), pytest: listRunner('pytest', red, ['modules/queue/py/tests/unit/test_lease.py'], new Set()) } })).toBe(1);

    const again = io(root, { clock: fakeClock('2026-11-11T11:00:00Z') }, new Set([keys]));
    expect(await testCommand.run(['--failed'], again.opts)).toBe(1);
    expect(again.calls.map((c) => c.files)).toEqual([[keys]]);
    expect(again.lines.at(-2)).toBe('lw test: red in 0.0s   re-run: lw test --failed');
  });

  it('collects only the live tests of the provider and names it for the network guard', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['--live', 'stripe'], t.opts)).toBe(0);
    expect(t.calls.map((c) => [c.files, c.env.LW_TEST_LIVE])).toEqual([[['modules/stripe/ts/tests/live/refund.test.mts'], 'stripe']]);
  });

  it('records the live exchanges with --live stripe --record', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['--live', 'stripe', '--record'], t.opts)).toBe(0);
    expect(t.calls[0]?.env.LW_TEST_RECORD_HTTP).toBe('1');
  });

  it('refuses --record without --live', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['cache', '--record'], t.opts)).toBe(2);
    expect(t.errors[0]).toBe('lw test: --record needs --live <provider>');
  });

  it('rewrites golden files with --update-golden and refuses it with CI=true', async () => {
    const root = await workspace();
    const local = io(root);
    expect(await testCommand.run(['cache', '--update-golden'], local.opts)).toBe(0);
    expect(local.calls[0]?.env.LW_TEST_UPDATE_GOLDEN).toBe('1');
    const ci = io(root, { env: { CI: 'true' } });
    expect(await testCommand.run(['cache', '--update-golden'], ci.opts)).toBe(2);
    expect(ci.errors[0]).toBe('lw test: --update-golden is refused with CI=true. Update the golden files on your machine and commit them.');
    expect(ci.calls).toEqual([]);
  });

  it('passes coverage to both runners', async () => {
    const t = io(await workspace());
    await testCommand.run(['queue', '--coverage'], t.opts);
    expect(t.calls.map((c) => [c.runner, c.coverage])).toEqual([
      ['vitest', true],
      ['pytest', true],
    ]);
  });

  it('passes testing.binaries to both runners in LW_TEST_BINARIES', async () => {
    const t = io(await workspace(), { config: { testing: { binaries: ['git>=2', 'uv'] } } });
    await testCommand.run(['queue'], t.opts);
    expect(t.calls.map((c) => [c.runner, c.env.LW_TEST_BINARIES])).toEqual([
      ['vitest', 'git>=2,uv'],
      ['pytest', 'git>=2,uv'],
    ]);
  });

  it('creates the testing.buckets on the MinIO of the run', async () => {
    const root = await workspace();
    await put(root, { 'modules/cache/module.toml': 'name = "cache"\nrequires = ["kernel"]\n[testing]\nservices = ["minio"]\n', 'modules/cache/ts/tests/integration/store.test.mts': UNIT });
    const created: Array<[string, readonly string[]]> = [];
    const loadDev = async (): Promise<DevApi> => ({ createBuckets: async (url: string, buckets: readonly string[]) => void created.push([url, buckets]) }) as unknown as DevApi;
    const s3 = { LW_TEST_S3_ENDPOINT: 'http://127.0.0.1:9000', LW_TEST_S3_ACCESS_KEY: '0a1b2c', LW_TEST_S3_SECRET_KEY: '3d4e5f' };
    const t = io(root, { config: { testing: { buckets: ['media', 'exports'] } }, env: { DEVBOX_TOKENS: '8', ...s3 }, services: undefined, loadDev });
    expect(await testCommand.run(['cache', '--tier', 'integration', '--local'], t.opts), t.errors.join('\n')).toBe(0);
    expect(created).toEqual([[`http://${s3.LW_TEST_S3_ACCESS_KEY}:${s3.LW_TEST_S3_SECRET_KEY}@127.0.0.1:9000`, ['media', 'exports']]]);
  });

  it('flags a changed expect line in a commit with no source change', async () => {
    const root = await workspace();
    await put(root, { 'modules/cache/ts/tests/unit/services/keys.test.mts': UNIT.replace('toBe(2)', 'toBe(3)') });
    await git(root, 'commit', '-q', '-am', 'test: loosen');
    const sha = (await git(root, 'rev-parse', '--short', 'HEAD')).trim();
    await put(root, { 'modules/cache/ts/src/services/keys.mts': 'export const keys = 3;\n', 'modules/cache/ts/tests/unit/services/keys.test.mts': UNIT });
    await git(root, 'commit', '-q', '-am', 'fix: keys');
    const t = io(root);
    expect(await testCommand.run([], t.opts)).toBe(0);
    expect(t.lines).toContain(`warning: commit ${sha} changes an expect line in modules/cache/ts/tests/unit/services/keys.test.mts and no source line`);
    expect(t.lines.filter((l) => l.startsWith('warning: '))).toHaveLength(1);
  });

  it('refuses a target that is not installed', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['cache', '--target', 'circleci'], t.opts)).toBe(2);
    expect(t.errors[0]).toBe('lw test: target circleci is unknown. Known targets: local, devbox-ssh, devbox-runpod, actions, fake. Use --local or --devbox.');
  });

  it('runs a remote target and keeps its record here', async () => {
    const root = await workspace();
    const record = { ...scenarioRecord('red'), id: 'remote-run' };
    const t = io(root, { config: { testing: { targets: { fake: { code: 1, output: ['remote: lw test red'], record } } } } });
    expect(await testCommand.run(['cache', '--target', 'fake', '--seed', '3'], t.opts)).toBe(1);
    expect(t.calls).toEqual([]);
    expect(t.lines).toContain('remote: lw test red');
    expect(t.lines.at(-2)).toBe('lw test: red on target fake   re-run: lw test --failed');
    const kept = JSON.parse(await readFile(join(root, '.lw', 'test-runs', '2026-11-11T10-00-00-000Z.json'), 'utf8')) as { target: string; status: string; remoteId: string };
    expect(kept).toMatchObject({ target: 'fake', status: 'red', remoteId: 'remote-run' });
  });

  it('writes no file for a remote record whose id leaves the records folder', async () => {
    const root = await workspace();
    const record = { ...scenarioRecord('green'), id: '../../escape' };
    const t = io(root, { config: { testing: { targets: { fake: { code: 0, record } } } } });
    expect(await testCommand.run(['cache', '--target', 'fake'], t.opts)).toBe(2);
    expect(t.errors[0]).toMatch(/^lw test: target fake failed as infrastructure \(bad-record\): /);
    expect(existsSync(join(root, 'escape.json'))).toBe(false);
    expect(existsSync(join(root, '.lw', 'test-runs'))).toBe(false);
  });

  it('saves a remote record under a local id and keeps the remote id', async () => {
    const root = await workspace();
    const record = { ...scenarioRecord('green'), id: 'zzz' };
    const t = io(root, { config: { testing: { targets: { fake: { code: 0, record } } } } });
    expect(await testCommand.run(['cache', '--target', 'fake'], t.opts)).toBe(0);
    expect(await readdir(join(root, '.lw', 'test-runs'))).toEqual(['2026-11-11T10-00-00-000Z.json']);
    const kept = JSON.parse(await readFile(join(root, '.lw', 'test-runs', '2026-11-11T10-00-00-000Z.json'), 'utf8')) as { id: string; remoteId: string };
    expect(kept).toMatchObject({ id: '2026-11-11T10-00-00-000Z', remoteId: 'zzz' });
  });

  it('refuses a remote record with a path outside the checkout', async () => {
    const root = await workspace();
    const green = scenarioRecord('green');
    for (const path of ['/etc/passwd', '../../outside.test.mts']) {
      const record = { ...green, files: [{ ...(green.files[0] as FileResult), path }] };
      const t = io(root, { config: { testing: { targets: { fake: { code: 0, record } } } } });
      expect(await testCommand.run(['cache', '--target', 'fake'], t.opts)).toBe(2);
      expect(t.errors[0]).toMatch(/\(bad-record\)/);
    }
    expect(existsSync(join(root, '.lw', 'test-runs'))).toBe(false);
  });

  it('prints no raw control character of a remote run', async () => {
    const root = await workspace();
    const t = io(root, { config: { testing: { targets: { fake: { code: 0, output: ['remote \u001b[2J says'], record: scenarioRecord('green') } } } } });
    expect(await testCommand.run(['cache', '--target', 'fake'], t.opts)).toBe(0);
    expect(t.lines.some((l) => l.includes('\u001b'))).toBe(false);
    expect(t.lines).toContain('remote �[2J says');
  });

  it('runs a runner flag on a devbox target through devbox run', async () => {
    const t = await selector();
    expect(await testCommand.run(['queue', '--tier', 'unit', '--target', 'devbox-runpod'], t.opts)).toBe(0);
    expect(t.exec.calls.map((c) => c.args[1])).toEqual(['version', 'run']);
    expect(t.exec.calls[1]?.args.at(-1)).toContain(`LW_TEST_ARGS='${JSON.stringify(['queue', '--tier', 'unit'])}' exec npx lw test --direct --args-from-env`);
  });

  it('runs devbox verify for --gate --base, as lw verify passes them', async () => {
    const root = await workspace();
    await put(root, { 'node_modules/.bin/devbox': '' });
    const green = JSON.stringify({ run: 'r1', at: null, client: '4.15.0', branch: 'main', commit: 'abc1234', target: 'lan1', scope: 'full', complete: true, steps: [] });
    const answers: Record<string, string[]> = { version: ['devbox 4.15.0', 'protocol 4'], result: [green] };
    const exec = scriptedExec((_cmd, args) => ({ lines: answers[args[1] ?? ''] ?? ['devbox: green (0 steps: 0 ran, 0 carried)'] }));
    const t = io(root, { targets: targetManager(testingConfig.parse({}), { exec }) });
    expect(await testCommand.run(['--gate', '--base', 'main', '--devbox'], t.opts)).toBe(0);
    expect(exec.calls.map((c) => c.args[1])).toEqual(['version', 'verify', 'result']);
  });

  it('passes SIGTERM to the devbox gate and keeps its failed and unfinished files in a stopped record', async () => {
    const root = await workspace();
    await put(root, { 'node_modules/.bin/devbox': '' });
    const failed = 'modules/cache/ts/tests/unit/services/keys.test.mts';
    const unfinished = 'modules/queue/ts/tests/unit/lease.test.mts';
    const stopped = JSON.stringify({ run: 'r1', at: null, client: '4.15.0', branch: 'main', commit: 'abc1234', target: 'lan1', scope: 'full', complete: false, steps: [{ name: 'ts:cache', outcome: 'fail', code: 1, failed_files: [failed] }], unfinished_files: [{ step: 'ts:queue', path: unfinished }] });
    const signals = new EventEmitter();
    let aborted = false;
    const exec = scriptedExec((_cmd, args, opts) => {
      if (args[1] === 'version') return { lines: ['devbox 4.15.0', 'protocol 4'] };
      if (args[1] === 'result') return { lines: [stopped] };
      signals.emit('SIGTERM');
      aborted = opts.signal?.aborted === true;
      return { lines: ['devbox verify: stopped by SIGTERM'], code: 143 };
    });
    const t = io(root, { targets: targetManager(testingConfig.parse({}), { exec }), signals });
    expect(await testCommand.run(['--all', '--devbox'], t.opts)).toBe(143);
    expect(aborted).toBe(true);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
    expect(t.lines).toContain('lw test: stopped on target devbox-ssh   re-run: lw test --failed');
    expect(recordsOf(t.lines)).toEqual([{ test: { code: 143, attributable: false, failedFiles: [failed], unfinishedFiles: [unfinished] } }]);
  });

  it('exec runs one command on the target and exits with its code', async () => {
    const root = await workspace();
    const t = io(root, { config: { testing: { targets: { fake: { code: 4, output: ['checked'] } } } } });
    expect(await testCommand.run(['exec', '--target', 'fake', 'pnpm -r typecheck'], t.opts)).toBe(4);
    expect(t.lines).toContain('checked');
  });

  it('exec runs the command here on the local target', async () => {
    const root = await workspace();
    const t = io(root);
    expect(await testCommand.run(['exec', '--local', 'echo here > exec.txt'], t.opts)).toBe(0);
    expect(await readFile(join(root, 'exec.txt'), 'utf8')).toBe('here\n');
  });

  it('exec exits 2 and names the infra code when the target fails as infrastructure', async () => {
    const infra = { code: 'unreachable', message: 'devbox run exited 67' };
    const t = io(await workspace(), { config: { testing: { targets: { fake: { infra } } } } });
    expect(await testCommand.run(['exec', '--target', 'fake', 'true'], t.opts)).toBe(2);
    expect(t.errors[0]).toBe('lw test exec: target fake failed as infrastructure (unreachable): devbox run exited 67');
  });

  it('exits 2 and names the local command when a --target target finds no devbox', async () => {
    const infra = { code: 'unreachable', message: 'devbox verify exited 67: devbox verify: devbox is unreachable.' };
    const t = io(await workspace(), { config: { testing: { targets: { fake: { infra } } } } });
    expect(await testCommand.run(['--all', '--target', 'fake'], t.opts)).toBe(2);
    expect(t.calls).toEqual([]);
    expect(t.errors).toEqual([
      'lw test: target fake failed as infrastructure (unreachable): devbox verify exited 67: devbox verify: devbox is unreachable.',
      'lw test: no test ran. To run the tests on this machine: lw test --all --local',
    ]);
  });

  it('runs on this machine when the configured target finds no devbox', async () => {
    const root = await workspace();
    for (const [code, exit] of [['no-client', 0], ['devbox-64', 64], ['local-fallback', 64], ['unreachable', 67], ['no-target', 72]] as const) {
      const infra = { code, message: `devbox verify exited ${exit}: devbox verify: no devbox.` };
      const t = io(root, { config: { testing: { targets: { default: 'fake', fake: { infra } } } } });
      expect(await testCommand.run(['--all'], t.opts)).toBe(0);
      expect(t.calls.length).toBeGreaterThan(0);
      expect(t.errors).toEqual([]);
      expect(t.lines).toContain('lw test: target fake found no devbox, so the tests run on this machine. --target fake makes this an error.');
    }
    const kept = JSON.parse(await readFile(join(root, '.lw', 'test-runs', '2026-11-11T10-00-00-000Z.json'), 'utf8')) as { target: string; warnings: string[] };
    expect(kept.target).toBe('local');
    expect(kept.warnings).toContain('target fake found no devbox (no-target): devbox verify exited 72: devbox verify: no devbox.');
  });

  it('exits 2 when the configured target fails for a reason other than no devbox', async () => {
    const infra = { code: 'devbox-69', message: 'devbox verify exited 69: devbox verify: handshake refused.' };
    const t = io(await workspace(), { config: { testing: { targets: { default: 'fake', fake: { infra } } } } });
    expect(await testCommand.run(['--all'], t.opts)).toBe(2);
    expect(t.calls).toEqual([]);
    expect(t.errors[0]).toBe('lw test: target fake failed as infrastructure (devbox-69): devbox verify exited 69: devbox verify: handshake refused.');
  });

  it('says that the record is missing for a no-record result', async () => {
    const t = io(await workspace(), { config: { testing: { targets: { default: 'fake', fake: { code: 1, output: ['vitest   red   2 failed'] } } } } });
    expect(await testCommand.run(['--all'], t.opts)).toBe(2);
    expect(t.errors[0]).toMatch(/^lw test: target fake failed as infrastructure \(no-record\): /);
    expect(t.errors[1]).toBe('lw test: the run record is missing, so this run has no result. To run the tests on this machine: lw test --all --local');
  });

  it('starts the runners for a remote-style run whatever target the config names', async () => {
    const root = await workspace();
    const t = io(root, { config: { testing: { targets: { default: 'fake', full: 'fake' } } }, env: { LW_TEST_ARGS: JSON.stringify(['cache']) } });
    expect(await testCommand.run(['--args-from-env'], t.opts)).toBe(0);
    expect(t.calls.length).toBeGreaterThan(0);
    expect(decodeRecordLine(t.lines.at(-1) as string)).toMatchObject({ target: 'local', plan: { reason: 'selection cache' } });
  });

  it('runs a subcommand from its own file', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['rules'], t.opts)).toBe(0);
    expect(t.lines[0]).toBe('---');
  });

  it('refuses an unknown flag', async () => {
    const t = io(await workspace());
    expect(await testCommand.run(['--nope'], t.opts)).toBe(2);
    expect(t.errors[0]).toMatch(/^lw test: Unknown option '--nope'\./);
  });

  it('keeps the record of the run in .lw/test-runs', async () => {
    const root = await workspace();
    const t = io(root);
    await testCommand.run(['cache'], t.opts);
    expect(await readdir(join(root, '.lw', 'test-runs'))).toEqual(['2026-11-11T10-00-00-000Z.json']);
  });

  it('exits 2 and runs nothing when the Python environment does not match uv.lock', async () => {
    const root = await workspace();
    const bin = await tmpDir();
    await put(root, { 'uv.lock': 'version = 1\n' });
    await put(bin, { uv: '#!/bin/sh\necho "$@" > "$(dirname "$0")/uv-args"\nexit 1\n' });
    await chmod(join(bin, 'uv'), 0o755);
    const t = io(root, { env: { PATH: `${bin}:${process.env.PATH}` } });
    expect(await testCommand.run(['--all'], t.opts)).toBe(2);
    expect(await readFile(join(bin, 'uv-args'), 'utf8')).toBe('sync --all-packages --frozen --check\n');
    expect(t.errors.join('\n')).toContain('Run uv sync --all-packages --frozen, then run lw test again');
    expect(t.calls).toEqual([]);
  });

  it('runs the tests when the Python environment matches uv.lock', async () => {
    const root = await workspace();
    const bin = await tmpDir();
    await put(root, { 'uv.lock': 'version = 1\n' });
    await put(bin, { uv: '#!/bin/sh\nexit 0\n' });
    await chmod(join(bin, 'uv'), 0o755);
    const t = io(root, { env: { PATH: `${bin}:${process.env.PATH}` } });
    expect(await testCommand.run(['--all'], t.opts)).toBe(0);
    expect(t.calls.length).toBeGreaterThan(0);
  });
});
