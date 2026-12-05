import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ActionsTarget, mergeShardRecords } from '../../../../src/drivers/target/actions.mts';
import type { RunRecord } from '../../../../src/services/record.mts';
import { fakeClock } from '../../../../src/services/fake-clock.mts';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';
import { scenarioRecord } from '../../../../src/testing/contract.mts';
import { ghRun, logLine } from '../../../support/gh-run.mts';

function shard(files: string[], status: 'green' | 'red'): RunRecord {
  const base = scenarioRecord(status);
  return {
    ...base,
    plan: { ...base.plan, files },
    files: files.map((path) => ({ path, runner: 'vitest', tier: 'unit', status: status === 'red' ? 'fail' : 'pass', durationMs: 3, tests: 2, failures: status === 'red' ? ['fails'] : [] })),
  };
}

const json = (rec: RunRecord): string => `${JSON.stringify(rec, null, 2)}\n`;

const run = async (target: ActionsTarget, cwd?: string) => target.run(['--all'], { cwd: cwd ?? (await tmpDir()), onLine: () => undefined });

describe('actions target', () => {
  it('refuses a dirty tree', async () => {
    const exec = ghRun({ status: [' M modules/cache/ts/src/index.mts'] });
    const r = await run(new ActionsTarget({}, { exec, clock: fakeClock() }));
    expect(r).toMatchObject({ kind: 'infra', code: 'dirty-tree' });
    expect(r.kind === 'infra' && r.message).toContain('Commit and push');
    expect(exec.calls.some((c) => c.cmd === 'gh')).toBe(false);
  });

  it('dispatches the workflow with the arguments and a dispatch id as inputs', async () => {
    const exec = ghRun({ artifact: { 'record.json': json(scenarioRecord('green')) } });
    await run(new ActionsTarget({ workflow: 'gate.yml' }, { exec, clock: fakeClock(), dispatchId: () => '7-abc' }));
    expect(exec.calls.find((c) => c.cmd === 'gh' && c.args[0] === 'workflow')?.args).toEqual(['workflow', 'run', 'gate.yml', '--ref', 'feature', '-f', 'lw_test_args=["--all"]', '-f', 'lw_dispatch_id=7-abc']);
  });

  it('follows the run named after its dispatch id and never a newer run of another dispatch', async () => {
    const exec = ghRun({ artifact: { 'record.json': json(scenarioRecord('green')) } });
    const r = await run(new ActionsTarget({}, { exec, clock: fakeClock(), dispatchId: () => '7-abc' }));
    expect(r).toMatchObject({ kind: 'ran', code: 0 });
    expect(exec.calls.find((c) => c.args[1] === 'watch')?.args).toEqual(['run', 'watch', '42', '--exit-status']);
  });

  it('gives two dispatches on one commit different dispatch ids', async () => {
    const first = ghRun({ artifact: { 'record.json': json(scenarioRecord('green')) } });
    const second = ghRun({ artifact: { 'record.json': json(scenarioRecord('green')) } });
    await run(new ActionsTarget({}, { exec: first, clock: fakeClock() }));
    await run(new ActionsTarget({}, { exec: second, clock: fakeClock() }));
    const idOf = (exec: typeof first) => exec.calls.find((c) => c.args[0] === 'workflow')?.args.at(-1);
    expect(idOf(first)).toMatch(/^lw_dispatch_id=\d+-[0-9a-f]{12}$/);
    expect(idOf(first)).not.toBe(idOf(second));
  });

  it('gives config for a workflow without the lw_test_args input', async () => {
    const said = 'could not create workflow dispatch event: HTTP 422: Unexpected inputs provided: ["lw_test_args"] (https://api.github.com/repos/o/r/actions/workflows/1/dispatches)';
    const exec = ghRun({ dispatch: { code: 1, lines: [said] } });
    const r = await run(new ActionsTarget({ workflow: 'gate.yml' }, { exec, clock: fakeClock() }));
    expect(r).toMatchObject({ kind: 'infra', code: 'config' });
    expect(r.kind === 'infra' && r.message).toContain('gate.yml has no workflow_dispatch input lw_test_args');
    expect(r.kind === 'infra' && r.message).toContain(said);
  });

  it('reads the run record from the downloaded record artifact', async () => {
    const cwd = await tmpDir();
    const lines: string[] = [];
    const exec = ghRun({ log: [logLine('lw test', 'vitest   ok    3 tests')], artifact: { 'record.json': json(shard(['a', 'b'], 'red')) } });
    const r = await new ActionsTarget({}, { exec, clock: fakeClock() }).run(['--all'], { cwd, onLine: (l) => lines.push(l) });
    expect(r).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red', exitCode: 1, target: 'actions', plan: { files: ['a', 'b'] } } });
    const dir = join(cwd, '.lw', 'test-runs', 'actions', '42');
    expect(exec.calls.find((c) => c.args[1] === 'download')?.args).toEqual(['run', 'download', '42', '-n', 'lw-test-record', '-D', dir]);
    expect(lines).toContain(logLine('lw test', 'vitest   ok    3 tests'));
    expect(existsSync(dir)).toBe(false);
  });

  it('merges shard records and checks the counts', async () => {
    const artifact = {
      'lw-test-record-1/record.json': json(shard(['a', 'b'], 'green')),
      'lw-test-record-1/output.txt': 'lw test: green\n',
      'lw-test-record-2/record.json': json(shard(['c'], 'red')),
      'count.txt': '3\n',
    };
    const r = await run(new ActionsTarget({}, { exec: ghRun({ artifact }), clock: fakeClock() }));
    expect(r).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red', exitCode: 1, target: 'actions' } });
    expect(r.kind === 'ran' && r.record.files.map((f) => f.path)).toEqual(['a', 'b', 'c']);
    expect(r.kind === 'ran' && r.record.plan.files).toEqual(['a', 'b', 'c']);

    const short = { ...artifact, 'count.txt': '4\n' };
    expect(await run(new ActionsTarget({}, { exec: ghRun({ artifact: short }), clock: fakeClock() }))).toMatchObject({ kind: 'infra', code: 'shard-count' });
  });

  it('refuses shard records without a count file', () => {
    expect(mergeShardRecords({ records: [shard(['a'], 'green'), shard(['b'], 'green')], total: undefined })).toMatchObject({ problem: expect.stringContaining('no count.txt') });
  });

  it('gives bad-record for a forged shard record', async () => {
    const artifact = { 'record.json': json({ ...scenarioRecord('green'), id: '../../escape' }) };
    expect(await run(new ActionsTarget({}, { exec: ghRun({ artifact }), clock: fakeClock() }))).toMatchObject({ kind: 'infra', code: 'bad-record' });
  });

  it('gives no-record that names the missing artifact and no claim that no test ran', async () => {
    const r = await run(new ActionsTarget({}, { exec: ghRun({ log: [logLine('lw test', 'vitest   ok    3 tests')] }), clock: fakeClock() }));
    expect(r).toMatchObject({ kind: 'infra', code: 'no-record' });
    expect(r.kind === 'infra' && r.message).toBe(
      'run 42 has no lw-test-record artifact, so its run record is missing. The log above shows what ran. gh run download said: no valid artifacts found to download',
    );
  });

  it('gives no-record for an artifact without a record file', async () => {
    const r = await run(new ActionsTarget({}, { exec: ghRun({ artifact: { 'output.txt': 'npm ERR! missing script\n' } }), clock: fakeClock() }));
    expect(r).toMatchObject({ kind: 'infra', code: 'no-record' });
    expect(r.kind === 'infra' && r.message).toContain('holds no record.json');
  });
});
