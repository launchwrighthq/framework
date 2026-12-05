// The gate fails when a module's contract suite fails. The gate runs its contracts
// step on a fixture module with a deliberately broken driver, and on the same module without it.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAYGROUND, REPO } from '../support/playground.mts';

const GATE = join(REPO, 'tools/repo/gate.sh');
const RECORD = 'verify: failures ';

function gate(modules: string): { status: number; out: string; stdout: string[] } {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'TEST' && k !== 'NODE_ENV'));
  const run = spawnSync('bash', [GATE, '--only', 'contracts', '--modules', modules], { cwd: REPO, encoding: 'utf8', env, timeout: 120_000 });
  if (run.error) throw run.error;
  return { status: run.status ?? 1, out: run.stdout + run.stderr, stdout: run.stdout.trimEnd().split('\n') };
}

describe('gate on a broken driver', () => {
  it('exits non-zero and names the module when a driver fails its contract suite', () => {
    const run = gate(join(PLAYGROUND, 'fixtures/gate/broken/modules'));
    expect(run.status).not.toBe(0);
    expect(run.out).toContain('-- contracts: widget FAILED');
    expect(run.out).toContain('gate: FAILED steps: contracts');
  });

  it('prints the result record of the failed step last on stdout', () => {
    const run = gate(join(PLAYGROUND, 'fixtures/gate/broken/modules'));
    const records = run.stdout.filter((line) => line.startsWith(RECORD));
    expect(records).toHaveLength(1);
    expect(run.stdout.at(-1)).toBe(records[0]);
    expect(JSON.parse((records[0] as string).slice(RECORD.length))).toEqual({ contracts: { code: 1, attributable: false, failedFiles: [] } });
  });

  it('exits 0 for the same module without the broken driver', () => {
    const run = gate(join(PLAYGROUND, 'fixtures/gate/good/modules'));
    expect(run.status, run.out).toBe(0);
    expect(run.out).toContain('gate: every step passed');
    expect(run.out).not.toContain(RECORD);
  });
});
