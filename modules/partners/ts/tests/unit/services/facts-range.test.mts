// The ranges of the partner reads: a preset and a custom range as a query field, the window of
// each in instants and in campaign days, and the refusal of a text that is no range.
import { describe, expect, it } from 'vitest';
import { dayWindowOf } from '../../../src/services/campaign-figures-views.mts';
import { type Range, rangeField, rangeWindow } from '../../../src/services/facts-range.mts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const PAST: Range = '2026-12-01T00:00:00.000Z/2026-12-15T00:00:00.000Z';
const RUNNING: Range = '2026-12-20T00:00:00.000Z/2026-12-23T00:00:00.000Z';

describe('rangeField', () => {
  it('takes a preset and a custom range, and gives 30 days for no range', () => {
    expect([rangeField.parse('7d'), rangeField.parse(PAST), rangeField.parse(undefined)]).toEqual(['7d', PAST, '30d']);
  });

  it('refuses a reversed range, a day that no month has and any other text', () => {
    const bad = ['2026-12-15T00:00:00.000Z/2026-12-01T00:00:00.000Z', '2026-02-30T00:00:00.000Z/2026-12-01T00:00:00.000Z', `${PAST}/x`, '2026-12-01/2026-12-02', '90d'];
    expect(bad.filter((range) => rangeField.safeParse(range).success)).toEqual([]);
  });
});

describe('rangeWindow', () => {
  it('gives the two instants of a custom range', () => {
    expect(rangeWindow(PAST, NOW)).toEqual({ from: new Date('2026-12-01T00:00:00.000Z'), to: new Date('2026-12-15T00:00:00.000Z') });
  });

  it('leaves the end of a running custom range open', () => {
    expect(rangeWindow(RUNNING, NOW)).toEqual({ from: new Date('2026-12-20T00:00:00.000Z'), to: null });
  });
});

describe('dayWindowOf', () => {
  it('gives the inclusive days of a custom range, through today at most', () => {
    expect(dayWindowOf(PAST, NOW)).toEqual({ from: '2026-12-01', to: '2026-12-14' });
    expect(dayWindowOf(RUNNING, NOW)).toEqual({ from: '2026-12-20', to: '2026-12-22' });
  });
});
