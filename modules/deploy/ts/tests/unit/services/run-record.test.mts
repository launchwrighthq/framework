import { describe, expect, it } from 'vitest';
import { currentStep, newestRuns, rollbackRun, runId, type RunRecord, runVerdict, type StepRecord } from '../../../src/index.mts';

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

describe('runVerdict', () => {
  const LOST_MS = 120_000;
  const beat = '2026-11-27T10:00:00.000Z';
  const at = (seconds: number): Date => new Date(Date.parse(beat) + seconds * 1000);

  it('gives the result of a finished record', () => {
    expect([runVerdict(makeRecord({ result: 'ok' }), at(9999), LOST_MS), runVerdict(makeRecord({ result: 'failed' }), at(9999), LOST_MS)]).toEqual(['ok', 'failed']);
  });

  it('calls a running record lost past the heartbeat limit', () => {
    const live = makeRecord({ result: 'running', heartbeatAt: beat });
    expect([runVerdict(live, at(119), LOST_MS), runVerdict(live, at(120), LOST_MS), runVerdict(live, at(121), LOST_MS)]).toEqual(['running', 'running', 'lost']);
  });

  it('counts from the start time when a running record has no heartbeat', () => {
    expect(runVerdict(makeRecord({ result: 'running', startedAt: beat }), at(121), LOST_MS)).toBe('lost');
  });

  it('calls a running record without a readable time lost', () => {
    expect(runVerdict(makeRecord({ result: 'running', heartbeatAt: 'soon' }), at(0), LOST_MS)).toBe('lost');
  });
});

describe('currentStep', () => {
  const step = (name: string, state: StepRecord['state']): StepRecord => ({ name, kind: 'fake', state, ms: 0 });

  it('names the running step before a queued one', () => {
    expect(currentStep(makeRecord({ steps: [step('images', 'changed'), step('migrate', 'running'), step('release', 'queued')] }))?.name).toBe('migrate');
  });

  it('names the first queued step after a finished step', () => {
    expect(currentStep(makeRecord({ steps: [step('images', 'changed'), step('migrate', 'queued'), step('release', 'queued')] }))?.name).toBe('migrate');
  });

  it('names no step of a finished record', () => {
    expect(currentStep(makeRecord({ steps: [step('images', 'changed')] }))).toBeUndefined();
  });
});

describe('newestRuns', () => {
  it('orders by start time, newest first, and cuts at the limit', () => {
    const live = [makeRecord({ run: 'r-1', startedAt: '2026-11-27T10:00:00.000Z' }), makeRecord({ run: 'r-3', startedAt: '2026-11-27T10:02:00.000Z' })];
    const logged = [makeRecord({ run: 'r-2', startedAt: '2026-11-27T10:01:00.000Z' })];
    expect([newestRuns(live, logged, 5).map((r) => r.run), newestRuns(live, logged, 2).map((r) => r.run)]).toEqual([
      ['r-3', 'r-2', 'r-1'],
      ['r-3', 'r-2'],
    ]);
  });

  it('takes the logged record of a run over its live record', () => {
    expect(newestRuns([makeRecord({ result: 'running' })], [makeRecord({ result: 'ok' })], 5)).toEqual([makeRecord({ result: 'ok' })]);
  });
});
