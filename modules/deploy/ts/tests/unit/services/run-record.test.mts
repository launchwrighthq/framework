import { describe, expect, it } from 'vitest';
import { rollbackRun, runId, type RunRecord } from '../../../src/index.mts';

function makeRecord(over: Partial<RunRecord>): RunRecord {
  return { run: 'r-1', environment: 'production', commit: 'a'.repeat(40), host: 'ci', result: 'ok', apply: true, startedAt: '2026-11-27T10:00:00.000Z', steps: [], releases: { web: 'rel-1' }, ...over };
}

describe('runId', () => {
  it('names the UTC date, the minute and four hex digits', () => {
    expect(runId(new Date('2026-11-27T10:12:59Z'), 'a1b2')).toBe('r-20261127-1012-a1b2');
  });
});

describe('rollbackRun', () => {
  it('takes the newest good apply before the newest record', () => {
    const runs = [makeRecord({ run: 'r-1' }), makeRecord({ run: 'r-2' }), makeRecord({ run: 'r-3', result: 'failed' }), makeRecord({ run: 'r-4' })];
    expect(rollbackRun(runs)?.run).toBe('r-2');
  });

  it('skips plan runs and runs without releases', () => {
    const runs = [makeRecord({ run: 'r-1' }), makeRecord({ run: 'r-2', apply: false }), makeRecord({ run: 'r-3', releases: {} }), makeRecord({ run: 'r-4' })];
    expect(rollbackRun(runs)?.run).toBe('r-1');
  });

  it('skips newer runs that released nothing, so the rollback leaves the running release', () => {
    // A CI push that changes no image records releases {}: r-2 still runs on the targets.
    const runs = [makeRecord({ run: 'r-1' }), makeRecord({ run: 'r-2', releases: { web: 'rel-2' } }), makeRecord({ run: 'r-3', releases: {} }), makeRecord({ run: 'r-4', result: 'failed', releases: {} })];
    expect(rollbackRun(runs)?.run).toBe('r-1');
  });

  it('takes the run that to names when it is a good apply', () => {
    const runs = [makeRecord({ run: 'r-1' }), makeRecord({ run: 'r-2', result: 'failed' }), makeRecord({ run: 'r-3' })];
    expect([rollbackRun(runs, 'r-1')?.run, rollbackRun(runs, 'r-2')]).toEqual(['r-1', undefined]);
  });
});
