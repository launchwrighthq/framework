import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { costFlagFailures, flagRecord, spentUsd } from '../../../src/services/cost.mts';
import { labProject } from '../../support/lab-project.mts';

function run(id: string, totalUsd: number): object {
  return { id, commit: 'abc12345', startedAt: '2026-11-24T15:30:00.000Z', variants: ['a'], inputs: {}, flags: {}, result: { variants: {}, totalUsd } };
}

describe('costFlagFailures', () => {
  it('needs a cap for a run that leaves the machine or rents', () => {
    expect(costFlagFailures({ allowNetwork: true })).toEqual(['--allow-network and --rent need --max-usd <n>']);
    expect(costFlagFailures({ rent: true, maxUsd: 0.1 })).toEqual([]);
  });

  it('refuses a bad concurrency level and a bad baseline id', () => {
    expect(costFlagFailures({ concurrency: [1, 0], baseline: 'last' })).toEqual(['--concurrency 1,0 needs whole numbers of 1 or more', '--baseline last is not a run id']);
  });
});

describe('flagRecord', () => {
  it('keeps only the flags that change the run', () => {
    expect(flagRecord({ dryRun: false, allowNetwork: true, maxUsd: 0.1, concurrency: [1] })).toEqual({ allowNetwork: true, maxUsd: 0.1 });
    expect(flagRecord({ concurrency: [1, 8] })).toEqual({ concurrency: [1, 8] });
  });
});

describe('spentUsd', () => {
  it('sums the total USD of every run', async () => {
    const root = await labProject({
      'lab/m/runs/20261124-1530-abc12345/run.json': run('20261124-1530-abc12345', 0.25),
      'lab/m/runs/20261124-1531-abc12345/run.json': run('20261124-1531-abc12345', 0.5),
    });
    expect(await spentUsd(join(root, 'lab/m'))).toBe(0.75);
  });

  it('gives null for an experiment with no run', async () => {
    const root = await labProject({ 'lab/m/meta.json': {} });
    expect(await spentUsd(join(root, 'lab/m'))).toBeNull();
  });
});
