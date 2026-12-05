import { describe, expect, it } from 'vitest';
import type { LedgerRecord } from '../../../src/services/ledger.mts';
import type { RunRecord } from '../../../src/services/run.mts';
import { runView } from '../../../src/services/run-view.mts';

const RUN: RunRecord = { id: '20261124-1530-abc12345', commit: 'abc12345', startedAt: '2026-11-24T15:30:00.000Z', variants: ['a', 'b'], inputs: {}, flags: { concurrency: [1, 8] }, result: { variants: {}, totalUsd: 0 } };

function unit(variant: string, level: number, id: string, extra: Record<string, unknown> = {}): LedgerRecord {
  return { unit: `${variant}@${level}/${id}`, variant, concurrency: level, case: id, input: `in ${id}`, latencyMs: 5, usd: 0, ...extra };
}

describe('runView', () => {
  it('puts the outputs of each variant side by side per case at the first level', () => {
    const view = runView(RUN, [unit('a', 1, 'c1', { output: 'x', passed: true }), unit('b', 1, 'c1', { error: 'HTTP 500' }), unit('a', 8, 'c1', { output: 'late' })]);
    expect(view.cases).toEqual([
      { id: 'c1', input: 'in c1', outputs: { a: { output: 'x', passed: true, latencyMs: 5, usd: 0 }, b: { error: 'HTTP 500', latencyMs: 5, usd: 0 } } },
    ]);
  });

  it('gives the rows of each variant of a data run', () => {
    const view = runView(RUN, [{ unit: 'data:a', variant: 'a', rows: [{ id: 1 }] }]);
    expect(view).toEqual({ run: RUN, rows: { a: [{ id: 1 }] } });
  });
});
