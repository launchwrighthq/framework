import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareVersions, findClient, mainCheckoutOf, protocolOf, verdictSteps, verifyResult } from '../../../../src/drivers/target/devbox-client.mts';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';

const STARTED = new Date('2026-11-14T10:00:00.000Z');
const NONE = { code: 0, lines: [] };
const A = 'modules/a/ts/tests/unit/a.test.mts';
const P = 'modules/a/py/tests/integration/test_p.py';

type Step = { name: string; outcome: string; code: number; failed_files: string[] };
type Unfinished = { step: string; path: string };

/**
 * The output of `devbox result --json` for a record of `steps`, written `at` seconds after the
 * epoch. A client from before the unfinished files prints no `unfinished_files` key.
 */
function json(steps: Step[], at: number | null = null, unfinished?: Unfinished[]): { code: number; lines: string[] } {
  const record = { run: 'r1', at, client: '4.15.0', branch: 'main', commit: 'abc1234', target: 'lan1', scope: 'full', complete: unfinished === undefined, steps };
  return { code: 0, lines: [JSON.stringify(unfinished === undefined ? record : { ...record, unfinished_files: unfinished })] };
}

const PASS: Step = { name: 'typecheck', outcome: 'pass', code: 0, failed_files: [] };

describe('verifyResult', () => {
  it('gives a green record for exit 0 with the verdict line of the client and the commit of the record', () => {
    const r = verifyResult(0, ['devbox: green (1 steps: 0 ran, 1 carried)'], json([PASS]), STARTED);
    expect(r).toMatchObject({ kind: 'ran', code: 0, record: { status: 'green', exitCode: 0, commit: 'abc1234', files: [], warnings: [], plan: { reason: 'devbox: green (1 steps: 0 ran, 1 carried)' } } });
    expect(r.kind === 'ran' && r.record.id).toBe('2026-11-14T10-00-00-000Z');
  });

  it('gives a red record with the failed files of every failed step and one warning per step', () => {
    const steps = [PASS, { name: 'ts:a', outcome: 'fail', code: 1, failed_files: [A] }, { name: 'py:a', outcome: 'fail', code: 1, failed_files: [P] }];
    const r = verifyResult(1, ['devbox: red (ts:a failed: 1 files; py:a failed: 1 files)'], json(steps), STARTED);
    expect(r).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red', exitCode: 1 } });
    expect(r.kind === 'ran' && r.record.files).toEqual([
      { path: A, runner: 'vitest', tier: 'unit', status: 'fail', durationMs: 0, tests: 0, failures: [] },
      { path: P, runner: 'pytest', tier: 'integration', status: 'fail', durationMs: 0, tests: 0, failures: [] },
    ]);
    expect(r.kind === 'ran' && r.record.warnings).toEqual(['devbox step ts:a failed with code 1: devbox result --log ts:a', 'devbox step py:a failed with code 1: devbox result --log py:a']);
  });

  it('gives an error record for a failed step with another code, and a crash record for a signal', () => {
    const lint = { name: 'typecheck', outcome: 'fail', code: 2, failed_files: [] };
    expect(verifyResult(2, [], json([lint]), STARTED)).toMatchObject({ kind: 'ran', code: 2, record: { status: 'error', files: [], warnings: ['devbox step typecheck failed with code 2: devbox result --log typecheck'] } });
    expect(verifyResult(137, [], json([{ ...lint, code: 137 }]), STARTED)).toMatchObject({ kind: 'ran', code: 3, record: { status: 'crash' } });
  });

  it('gives a stopped record for exit 143 with the failed files and the unfinished files of the record', () => {
    // A stopped gate has no step line for the step that still ran: its files come in their own key.
    const unfinished = [{ step: 'py:a', path: P }, { step: 'ts:a', path: A }];
    const r = verifyResult(143, ['devbox verify: stopped by SIGTERM'], json([{ name: 'ts:a', outcome: 'fail', code: 1, failed_files: [A] }], null, unfinished), STARTED);
    expect(r).toMatchObject({ kind: 'ran', code: 143, record: { status: 'stopped', exitCode: 143 } });
    expect(r.kind === 'ran' && r.record.files.map((f) => [f.path, f.status])).toEqual([
      [A, 'fail'],
      [P, 'unfinished'],
    ]);
  });

  it('gives a stopped record with the failed files alone when devbox result lists no unfinished file', () => {
    const r = verifyResult(143, [], json([{ name: 'ts:a', outcome: 'fail', code: 1, failed_files: [A] }], null, []), STARTED);
    expect(r).toMatchObject({ kind: 'ran', code: 143, record: { status: 'stopped', exitCode: 143 } });
    expect(r.kind === 'ran' && r.record.files.map((f) => [f.path, f.status])).toEqual([[A, 'fail']]);
  });

  it('adds an infra warning for each ::devbox-infra:: line and exits 3 for a green run', () => {
    const r = verifyResult(0, ['::devbox-infra::oom', '::devbox-infra::queue', '::devbox-infra::oom'], json([PASS]), STARTED);
    expect(r).toMatchObject({ kind: 'ran', code: 3, record: { status: 'green', exitCode: 0 } });
    expect(r.kind === 'ran' && r.record.warnings).toEqual([
      'devbox infra: oom. The test result may not hold; run again.',
      'devbox infra: queue. The test result may not hold; run again.',
    ]);
  });

  it('exits 1 for a red run with an infra line and keeps the warning', () => {
    const r = verifyResult(1, ['::devbox-infra::oom'], json([{ name: 'ts:a', outcome: 'fail', code: 1, failed_files: [A] }]), STARTED);
    expect(r).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red' } });
    expect(r.kind === 'ran' && r.record.warnings).toContain('devbox infra: oom. The test result may not hold; run again.');
  });

  it('names a devbox code by its infra line', () => {
    const r = verifyResult(79, ['devbox verify: cancelled by a newer gate of this checkout (pid 41)', '::devbox-infra::cancelled'], NONE, STARTED);
    expect(r).toEqual({ kind: 'infra', code: 'cancelled', message: 'devbox verify exited 79: devbox verify: cancelled by a newer gate of this checkout (pid 41)' });
  });

  it('names strict exit 67 unreachable, as the target contract does', () => {
    expect(verifyResult(67, ['devbox verify: devbox is unreachable.'], NONE, STARTED)).toEqual({
      kind: 'infra',
      code: 'unreachable',
      message: 'devbox verify exited 67: devbox verify: devbox is unreachable.',
    });
  });

  it('names any other devbox code by its number', () => {
    expect(verifyResult(64, ['devbox verify: DEVBOX_STRICT=1 refuses to run the gate on this machine. Nothing ran.'], NONE, STARTED)).toMatchObject({ kind: 'infra', code: 'devbox-64' });
  });

  it('reports no-record when devbox result finds no record or prints no JSON record', () => {
    const none = { code: 1, lines: ['devbox result: no record in /x/.git/devbox/records; devbox verify writes one after each gate'] };
    expect(verifyResult(1, [], none, STARTED)).toMatchObject({ kind: 'infra', code: 'no-record' });
    expect(verifyResult(0, [], { code: 0, lines: ['test pass 3 code 0'] }, STARTED)).toMatchObject({ kind: 'infra', code: 'no-record' });
  });

  it('keeps a red gate a test result from its verdict line when devbox result gives no record', () => {
    const lines = ['==> gate', 'devbox: red (lw-check failed; unit failed: 3 files; web-e2e failed: 1 files)'];
    const r = verifyResult(1, lines, { code: 1, lines: [] }, STARTED);
    expect(r).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red', exitCode: 1 } });
    const warnings = r.kind === 'ran' ? r.record.warnings : [];
    expect(warnings.slice(0, 3)).toEqual([
      'devbox step lw-check failed with code 1: devbox result --log lw-check',
      'devbox step unit failed with code 1: devbox result --log unit',
      'devbox step web-e2e failed with code 1: devbox result --log web-e2e',
    ]);
    expect(warnings[3]).toContain('devbox infra: no record of this gate (devbox result --json exited 1: the run printed nothing)');
  });

  it('reads the failed steps of a red verdict line and nothing from a green or missing verdict', () => {
    expect(verdictSteps(1, ['devbox: red (ruff failed)'])).toEqual([{ name: 'ruff', outcome: 'fail', code: 1, failed_files: [] }]);
    expect(verdictSteps(0, ['devbox: green (2 steps: 2 ran, 0 carried)'])).toBeNull();
    expect(verdictSteps(1, ['==> gate'])).toBeNull();
  });

  it('reports no-record for a record older than the gate, which another gate wrote', () => {
    const before = Math.floor(STARTED.getTime() / 1000) - 60;
    const r = verifyResult(1, ['devbox verify: refusing .devbox/steps line 3'], json([PASS], before), STARTED);
    expect(r).toMatchObject({ kind: 'infra', code: 'no-record' });
    expect(r.kind === 'infra' && r.message).toContain('run r1, is older than this gate');
  });
});

/** A main checkout at `<dir>/main` with a linked worktree at `<dir>/main/.claude/worktrees/w1`. */
async function checkouts(): Promise<{ main: string; tree: string }> {
  const main = join(await tmpDir(), 'main');
  const tree = join(main, '.claude', 'worktrees', 'w1');
  await mkdir(join(main, '.git', 'worktrees', 'w1'), { recursive: true });
  await writeFile(join(main, '.git', 'worktrees', 'w1', 'commondir'), '../..\n');
  await mkdir(tree, { recursive: true });
  await writeFile(join(tree, '.git'), 'gitdir: ../../../.git/worktrees/w1\n');
  return { main, tree };
}

async function install(root: string): Promise<void> {
  await mkdir(join(root, 'node_modules', '.bin'), { recursive: true });
  await writeFile(join(root, 'node_modules', '.bin', 'devbox'), '');
}

describe('findClient', () => {
  it('takes the client of the main checkout for a worktree without one', async () => {
    const { main, tree } = await checkouts();
    await install(main);
    expect(mainCheckoutOf(tree)).toBe(main);
    expect(findClient(tree)).toEqual({ bin: join(main, 'node_modules', '.bin', 'devbox'), dir: join(main, 'node_modules', '@launchwrighthq', 'devbox-client') });
  });

  it('prefers the client of the worktree over the main checkout', async () => {
    const { main, tree } = await checkouts();
    await install(main);
    await install(tree);
    expect(findClient(tree)?.bin).toBe(join(tree, 'node_modules', '.bin', 'devbox'));
  });

  it('keeps the project folder below the top of a worktree', async () => {
    const { main, tree } = await checkouts();
    await install(join(main, 'playground'));
    await mkdir(join(tree, 'playground'));
    expect(findClient(join(tree, 'playground'))?.bin).toBe(join(main, 'playground', 'node_modules', '.bin', 'devbox'));
  });

  it('finds no client in a main checkout without node_modules', async () => {
    const { main } = await checkouts();
    expect(mainCheckoutOf(main)).toBeNull();
    expect(findClient(main)).toBeNull();
  });

  it('treats a .git file without commondir as no worktree', async () => {
    const root = await tmpDir();
    await writeFile(join(root, '.git'), 'gitdir: ../.git/modules/sub\n');
    expect(mainCheckoutOf(root)).toBeNull();
  });
});

describe('protocolOf', () => {
  it('gives the release major as the protocol from 2.0.0 on', () => {
    expect(protocolOf('2.0.0')).toBe(2);
    expect(protocolOf('2.4.1')).toBe(2);
    expect(protocolOf('3.0.0')).toBe(3);
  });
});

describe('compareVersions', () => {
  it('orders versions by number and not by text', () => {
    expect(compareVersions('4.10.0', '4.2.0')).toBeGreaterThan(0);
    expect(compareVersions('4.1.9', '4.2.0')).toBeLessThan(0);
    expect(compareVersions('4.2.0', '4.2.0')).toBe(0);
  });
});

describe('verifyResult for --failed', () => {
  it('gives a green record when devbox had nothing to run and wrote no record', () => {
    const old = json([{ name: 'ts:a', outcome: 'fail', code: 1, failed_files: [A] }], STARTED.getTime() / 1000 - 60);
    for (const result of [old, { code: 1, lines: ['devbox result: no record'] }]) {
      const r = verifyResult(0, ['devbox: nothing failed in the last run'], result, STARTED, ['--failed']);
      expect(r).toMatchObject({ kind: 'ran', code: 0, record: { status: 'green', files: [], warnings: [], plan: { full: false } } });
    }
  });

  it('keeps an old record an infra result when the gate failed', () => {
    const old = json([PASS], STARTED.getTime() / 1000 - 60);
    expect(verifyResult(1, ['devbox: stopped'], old, STARTED, ['--failed'])).toMatchObject({ kind: 'infra', code: 'no-record' });
  });
});
