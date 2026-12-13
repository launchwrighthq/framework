import { describe, expect, it } from 'vitest';
import { changedFiles, type GateStep, readRecord, runGate, stepLine, touches } from '../../../src/index.mts';
import { sink, tempRepo } from '../../support/repo.mts';

/** A repository on branch `feature` with one changed file under apps/api and one untracked file. */
function featureRepo(): string {
  const repo = tempRepo({ 'apps/api/a.ts': 'a\n', 'apps/web/w.ts': 'w\n', 'docs/x.md': 'x\n' });
  repo.git('checkout', '-q', '-b', 'feature');
  repo.write('apps/api/a.ts', 'a2\n');
  repo.git('commit', '-qam', 'change api');
  repo.write('notes.txt', 'untracked\n');
  return repo.root;
}

describe('test impact', () => {
  it('lists the files changed since the merge base, and untracked files', async () => {
    expect(await changedFiles(featureRepo(), 'main')).toEqual(['apps/api/a.ts', 'notes.txt']);
  });

  it('a step without when always runs; a step with when runs when a file matches a glob', () => {
    expect(touches({}, [])).toBe(true);
    expect(touches({ when: ['apps/api/**'] }, ['apps/api/src/x.ts'])).toBe(true);
    expect(touches({ when: ['apps/web/**', '*.json'] }, ['apps/api/src/x.ts', 'docs/a.md'])).toBe(false);
    expect(touches({ when: ['**/*.md'] }, ['docs/a.md'])).toBe(true);
  });
});

describe('the gate', () => {
  const steps: GateStep[] = [
    { name: 'lint', cmd: 'echo lint ok' },
    { name: 'test:api', cmd: 'echo api ok', when: ['apps/api/**'] },
    { name: 'test:web', cmd: 'echo web ok', when: ['apps/web/**'] },
    { name: 'broken', cmd: 'echo boom; exit 2' },
    { name: 'slow', cmd: 'sleep 60', budgetMs: 300 },
  ];

  it('skips untouched steps, fails a red step and an over-budget step, one line per step with duration', async () => {
    const out = sink();
    const err = sink();
    const started = Date.now();
    const report = await runGate({ root: featureRepo(), steps, base: 'main', budgetMs: 60_000, out: out.write, err: err.write });
    // The slow step sleeps 60 s: an end well before that proves the budget killed it, also under load.
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(report.ok).toBe(false);
    expect(report.changed).toEqual(['apps/api/a.ts', 'notes.txt']);
    expect(report.steps.map((s) => [s.name, s.state])).toEqual([
      ['lint', 'ok'],
      ['test:api', 'ok'],
      ['test:web', 'skip'],
      ['broken', 'fail'],
      ['slow', 'hung'],
    ]);
    expect(out.lines[0]).toBe('verify: 2 changed files since main');
    expect(out.lines[1]).toMatch(/^ok {4}lint {6} +\d+\.\ds$/);
    expect(out.lines[3]).toBe('skip  test:web  -      no changed file matches when');
    expect(out.lines[4]).toMatch(/^fail  broken {4} +\d+\.\ds  exit 2$/);
    expect(out.lines[5]).toMatch(/^hung  slow {6} +\d+\.\ds  no end within its 0\.3s budget, killed$/);
    expect(out.lines[6]).toMatch(/^verify: red in \d+\.\ds$/);
    expect(err.lines).toEqual(['  | boom']);
  });

  it('--all runs every step; a git failure runs every step and says why', async () => {
    const green = steps.slice(0, 3);
    const all = sink();
    const r1 = await runGate({ root: featureRepo(), steps: green, base: 'main', budgetMs: 60_000, all: true, out: all.write, err: () => undefined });
    expect(r1.ok).toBe(true);
    expect(r1.steps.every((s) => s.state === 'ok')).toBe(true);
    expect(all.lines[0]).toBe('verify: every step (--all)');

    const unknown = sink();
    const r2 = await runGate({ root: featureRepo(), steps: green, base: 'no-such-branch', budgetMs: 60_000, out: unknown.write, err: () => undefined });
    expect(r2.changed).toBeNull();
    expect(r2.steps.every((s) => s.state === 'ok')).toBe(true);
    expect(unknown.lines[0]).toMatch(/^verify: every step, because the changed files are unknown: git merge-base/);
    expect(unknown.lines.at(-1)).toMatch(/^verify: green in/);
  });

  it('runs a step of unbudgeted past its budget to its end', async () => {
    const outlasts: GateStep[] = [{ name: 'watched', cmd: 'sleep 1; echo done', budgetMs: 300 }];
    const report = await runGate({ root: featureRepo(), steps: outlasts, base: 'main', budgetMs: 300, all: true, unbudgeted: new Set(['watched']), out: () => undefined, err: () => undefined });
    expect(report.steps.map((s) => [s.name, s.state, s.code])).toEqual([['watched', 'ok', 0]]);
  });

  it('formats a step line', () => {
    expect(stepLine({ name: 'typecheck', state: 'ok', ms: 12_345 }, 9)).toBe('ok    typecheck   12.3s');
  });
});

/** A step that passes only when the step `other` runs at the same time: each waits up to 10 s for the other's mark. */
const meets = (self: string, other: string): string => `touch ${self}.started; for i in $(seq 200); do [ -f ${other}.started ] && exit 0; sleep 0.05; done; exit 1`;

describe('the parallel gate', () => {
  it('runs up to parallel steps at one time and prints the lines in config order', async () => {
    const out = sink();
    const steps: GateStep[] = [
      { name: 'left', cmd: meets('left', 'right') },
      { name: 'right', cmd: meets('right', 'left') },
    ];
    const report = await runGate({ root: featureRepo(), steps, base: 'main', budgetMs: 60_000, parallel: 2, all: true, out: out.write, err: () => undefined });
    expect(report.steps.map((s) => [s.name, s.state])).toEqual([
      ['left', 'ok'],
      ['right', 'ok'],
    ]);
    expect(out.lines.slice(1, 3).map((l) => l.split(/\s+/)[1])).toEqual(['left', 'right']);
  });

  it('starts a step with after only when each named step has ended', async () => {
    const steps: GateStep[] = [
      { name: 'build', cmd: 'sleep 0.3; touch built' },
      { name: 'other', cmd: 'true' },
      { name: 'test', cmd: 'test -f built', after: ['build'] },
    ];
    const report = await runGate({ root: featureRepo(), steps, base: 'main', budgetMs: 60_000, parallel: 3, all: true, out: () => undefined, err: () => undefined });
    expect(report.steps.map((s) => s.state)).toEqual(['ok', 'ok', 'ok']);
  });
});

describe('--retry-failed', () => {
  const steps: GateStep[] = [
    { name: 'lint', cmd: 'true' },
    { name: 'api', cmd: 'true', when: ['apps/api/**'] },
    { name: 'flaky', cmd: 'test -z "$FLAKY"' },
  ];
  const gate = (root: string, extra: Partial<Parameters<typeof runGate>[0]> = {}) =>
    runGate({ root, steps, base: 'main', budgetMs: 60_000, all: true, record: true, env: { ...process.env, FLAKY: '' }, out: () => undefined, err: () => undefined, ...extra });

  it('writes a record that names the commit and whether each step passed', async () => {
    const root = featureRepo();
    await gate(root, { env: { ...process.env, FLAKY: '1' } });
    const record = await readRecord(root);
    expect(record?.steps).toEqual({ lint: { cmd: 'true', passed: true }, api: { cmd: 'true', passed: true }, flaky: { cmd: 'test -z "$FLAKY"', passed: false } });
    expect(record?.dirty).toEqual({ 'notes.txt': expect.stringMatching(/^[a-f0-9]{64}$/) });
  });

  it('carries the passed steps and runs the failed one again when no file changed', async () => {
    const root = featureRepo();
    await gate(root, { env: { ...process.env, FLAKY: '1' } });
    const out = sink();
    const report = await gate(root, { retryFailed: (await readRecord(root)) ?? undefined, out: out.write });
    expect(report.ok).toBe(true);
    expect(report.steps.map((s) => [s.name, s.state, s.carried === true])).toEqual([
      ['lint', 'skip', true],
      ['api', 'skip', true],
      ['flaky', 'ok', false],
    ]);
    expect(out.lines[1]).toMatch(/^verify: --retry-failed: 0 files changed since the last run at [a-f0-9]{12}; 2 passed steps carried$/);
    expect((await readRecord(root))?.steps.flaky?.passed).toBe(true);
  });

  it('runs a passed step again when a file changed since the record touches it', async () => {
    const repo = tempRepo({ 'apps/api/a.ts': 'a\n', 'docs/x.md': 'x\n' });
    await gate(repo.root, { env: { ...process.env, FLAKY: '1' } });
    repo.write('apps/api/a.ts', 'changed\n');
    const report = await gate(repo.root, { retryFailed: (await readRecord(repo.root)) ?? undefined });
    expect(report.steps.map((s) => [s.name, s.state])).toEqual([
      ['lint', 'ok'],
      ['api', 'ok'],
      ['flaky', 'ok'],
    ]);
  });
});
