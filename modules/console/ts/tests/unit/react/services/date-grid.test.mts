import { describe, expect, it } from 'vitest';
import { monthGrid, shiftMonth, splitDateValue } from '../../../../src/react/services/date-grid.mts';

describe('monthGrid', () => {
  it('starts the weeks on Monday and fills them from the months around', () => {
    // The first of December 2026 is a Tuesday, and the month ends on a Thursday.
    const days = monthGrid({ year: 2026, month: 12 });
    expect(days.length).toBe(35);
    expect(days[0]).toEqual({ date: '2026-11-30', day: 30, inMonth: false });
    expect(days[1]).toEqual({ date: '2026-12-01', day: 1, inMonth: true });
    expect(days.at(-1)).toEqual({ date: '2027-01-03', day: 3, inMonth: false });
  });

  it('gives a February of four whole weeks no days of other months', () => {
    // The first of February 2027 is a Monday, and the month has 28 days.
    const days = monthGrid({ year: 2027, month: 2 });
    expect([days.length, days.every((d) => d.inMonth)]).toEqual([28, true]);
  });
});

describe('shiftMonth', () => {
  it('crosses the year in both directions', () => {
    expect([shiftMonth({ year: 2026, month: 12 }, 1), shiftMonth({ year: 2026, month: 1 }, -1)]).toEqual([
      { year: 2027, month: 1 },
      { year: 2025, month: 12 },
    ]);
  });
});

describe('splitDateValue', () => {
  it('reads a day and a day with a time', () => {
    expect([splitDateValue('2026-12-17'), splitDateValue('2026-12-17T21:05')]).toEqual([
      { date: '2026-12-17', time: null },
      { date: '2026-12-17', time: '21:05' },
    ]);
  });

  it('refuses a day that the calendar does not hold and a bad time', () => {
    expect([splitDateValue('2026-02-30'), splitDateValue('2026-12-17T25:00'), splitDateValue(''), splitDateValue('17.12.2026')]).toEqual([null, null, null, null]);
  });
});
