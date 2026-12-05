import { describe, expect, it } from 'vitest';
import { isConsoleRange, rangeSpan } from '../../../../src/react/index.mts';

const NOW = Date.parse('2026-11-13T14:00:00Z');
const iso = (ms: number | null | undefined): string | null => (ms === null || ms === undefined ? null : new Date(ms).toISOString());

describe('rangeSpan', () => {
  it('runs today from midnight UTC to now, against yesterday to the same time', () => {
    const span = rangeSpan('today', NOW);
    expect([iso(span.from), iso(span.to)]).toEqual(['2026-11-13T00:00:00.000Z', '2026-11-13T14:00:00.000Z']);
    expect([iso(span.prior?.from), iso(span.prior?.to)]).toEqual(['2026-11-12T00:00:00.000Z', '2026-11-12T14:00:00.000Z']);
  });

  it('runs yesterday over the whole UTC day', () => {
    const span = rangeSpan('yesterday', NOW);
    expect([iso(span.from), iso(span.to)]).toEqual(['2026-11-12T00:00:00.000Z', '2026-11-13T00:00:00.000Z']);
    expect(iso(span.prior?.from)).toBe('2026-11-11T00:00:00.000Z');
  });

  it('runs 7d over the last 7 days, against the 7 days before', () => {
    const span = rangeSpan('7d', NOW);
    expect([iso(span.from), iso(span.prior?.from), iso(span.prior?.to)]).toEqual([
      '2026-11-06T14:00:00.000Z',
      '2026-10-30T14:00:00.000Z',
      '2026-11-06T14:00:00.000Z',
    ]);
  });

  it('runs all from the first record with no prior period', () => {
    expect(rangeSpan('all', NOW)).toEqual({ range: 'all', from: null, to: NOW, prior: null });
  });
});

describe('isConsoleRange', () => {
  it('accepts a listed range and refuses another text', () => {
    expect(isConsoleRange('30d')).toBe(true);
    expect(isConsoleRange('12d')).toBe(false);
  });
});
