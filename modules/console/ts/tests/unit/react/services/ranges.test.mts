import { describe, expect, it } from 'vitest';
import { customRange, isConsoleRange, isCustomRange, rangeSpan } from '../../../../src/react/index.mts';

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

  it('runs a custom range between its instants, against the period of the same length before', () => {
    const range = customRange(Date.UTC(2026, 10, 1), Date.UTC(2026, 10, 8));
    expect(range).toBe('2026-11-01T00:00:00.000Z/2026-11-08T00:00:00.000Z');
    const span = rangeSpan(range, NOW);
    expect([iso(span.from), iso(span.to), iso(span.prior?.from), iso(span.prior?.to)]).toEqual(['2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z', '2026-10-25T00:00:00.000Z', '2026-11-01T00:00:00.000Z']);
  });

  it('stops a running custom range at now, and its prior period at the same time', () => {
    const span = rangeSpan(customRange(Date.UTC(2026, 10, 12), Date.UTC(2026, 10, 14)), NOW);
    expect([iso(span.to), iso(span.prior?.from), iso(span.prior?.to)]).toEqual(['2026-11-13T14:00:00.000Z', '2026-11-10T00:00:00.000Z', '2026-11-11T14:00:00.000Z']);
  });

  it('refuses a text that is no range', () => {
    expect(() => rangeSpan('a/b', NOW)).toThrow(RangeError);
    expect(() => customRange(NOW, NOW)).toThrow(RangeError);
  });
});

describe('isConsoleRange', () => {
  it('accepts a listed range and refuses another text', () => {
    expect(isConsoleRange('30d')).toBe(true);
    expect(isConsoleRange('12d')).toBe(false);
  });
});

describe('isCustomRange', () => {
  it('accepts two UTC instants in order and refuses a preset or a broken text', () => {
    const range = '2026-11-01T00:00:00Z/2026-11-08T00:00:00Z';
    expect([isCustomRange(range), isConsoleRange(range)]).toEqual([true, true]);
    const bad = ['7d', `${range}/x`, '2026-11-08T00:00:00Z/2026-11-01T00:00:00Z', '2026-02-30T00:00:00Z/2026-11-01T00:00:00Z', '2026-11-01/2026-11-02', '/', null];
    expect(bad.filter(isCustomRange)).toEqual([]);
  });
});
