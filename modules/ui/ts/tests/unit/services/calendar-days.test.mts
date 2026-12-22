import { describe, expect, it } from 'vitest';
import { addMonths, daysInMonth, isCalendarDay, monthWeeks, spanLength } from '../../../src/services/calendar-days.mts';

describe('monthWeeks', () => {
  it('puts the days of December 2026 in weeks from Monday, with no day of another month', () => {
    const weeks = monthWeeks('2026-12-01', 1);
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(weeks[4]).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
  });

  it('takes six weeks when the month needs them, and four for a February that fits', () => {
    expect([monthWeeks('2026-08-01', 1).length, monthWeeks('2027-02-01', 1).length]).toEqual([6, 4]);
  });
});

describe('day math', () => {
  it('stops at the last day of a shorter month and knows leap years', () => {
    expect([addMonths('2026-01-31', 1), addMonths('2024-02-29', 12), addMonths('2026-01-15', -1)]).toEqual(['2026-02-28', '2025-02-28', '2025-12-15']);
    expect([daysInMonth(2024, 2), daysInMonth(2100, 2)]).toEqual([29, 28]);
    expect(spanLength({ first: '2026-12-01', last: '2026-12-14' })).toBe(14);
  });

  it('refuses a day that does not exist', () => {
    expect(['2026-02-28', '2026-02-30', '2026-2-3', ''].map(isCalendarDay)).toEqual([true, false, false, false]);
  });
});
