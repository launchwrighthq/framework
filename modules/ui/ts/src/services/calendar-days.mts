// The day math of the calendar on the Gregorian calendar, with no time zone and no clock. A day is
// the text `YYYY-MM-DD`, so two days compare with `<` and `===`.

/** A day as `YYYY-MM-DD`. */
export type CalendarDay = string;

/** A run of days. Both ends belong to it, and `first` is not after `last`. */
export interface DaySpan {
  first: CalendarDay;
  last: CalendarDay;
}

const DAY_MS = 86_400_000;
const SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `Date.UTC` reads the years 0 to 99 as 1900 to 1999, so the year is set apart. */
function utcMs(year: number, month: number, day: number): number {
  return new Date(0).setUTCFullYear(year, month - 1, day);
}

// The days outside these ends have no `YYYY-MM-DD` text.
const EARLIEST = utcMs(1, 1, 1);
const LATEST = utcMs(9999, 12, 31);

/** The UTC midnight of a day, in milliseconds. */
export function utcOfDay(day: CalendarDay): number {
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
  return utcMs(year, month, date);
}

/** The UTC day of a time in milliseconds. */
export function dayOfUtc(ms: number): CalendarDay {
  return new Date(Math.max(EARLIEST, Math.min(ms, LATEST))).toISOString().slice(0, 10);
}

/** The count of days in a month. `month` runs from 1 to 12. */
export function daysInMonth(year: number, month: number): number {
  return new Date(utcMs(year, month + 1, 0)).getUTCDate();
}

/** The day of a year, a month from 1 to 12 and a date. */
export function makeDay(year: number, month: number, date: number): CalendarDay {
  return dayOfUtc(utcMs(year, month, date));
}

/** True for the text of a day that exists: 30 February is none. */
export function isCalendarDay(value: string): boolean {
  return SHAPE.test(value) && dayOfUtc(utcOfDay(value)) === value;
}

export function addDays(day: CalendarDay, count: number): CalendarDay {
  return dayOfUtc(utcOfDay(day) + count * DAY_MS);
}

/** The same date `count` months on. A date past the end of that month gives its last day. */
export function addMonths(day: CalendarDay, count: number): CalendarDay {
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
  const first = new Date(utcMs(year, month + count, 1));
  const target = [first.getUTCFullYear(), first.getUTCMonth() + 1] as const;
  return makeDay(...target, Math.min(date, daysInMonth(...target)));
}

/** The first day of the month of `day`. It also names the month. */
export function monthOf(day: CalendarDay): CalendarDay {
  return `${day.slice(0, 8)}01`;
}

/** The days since the start of the week of `day`. `weekStart` runs from 1 (Monday) to 7 (Sunday). */
export function weekOffset(day: CalendarDay, weekStart: number): number {
  return (new Date(utcOfDay(day)).getUTCDay() - weekStart + 14) % 7;
}

/** The weeks of a month, each with 7 entries. An entry outside the month is null. */
export function monthWeeks(month: CalendarDay, weekStart: number): Array<Array<CalendarDay | null>> {
  const lead = weekOffset(month, weekStart);
  const count = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
  return Array.from({ length: Math.ceil((lead + count) / 7) }, (_week, week) =>
    Array.from({ length: 7 }, (_day, i) => {
      const date = week * 7 + i - lead;
      return date < 0 || date >= count ? null : addDays(month, date);
    }),
  );
}

/** `day`, or the end of the allowed days that it crosses. */
export function clampDay(day: CalendarDay, min: CalendarDay | undefined, max: CalendarDay | undefined): CalendarDay {
  if (min !== undefined && day < min) return min;
  return max !== undefined && day > max ? max : day;
}

/** The span between two days in any order. */
export function spanOf(a: CalendarDay, b: CalendarDay): DaySpan {
  return a <= b ? { first: a, last: b } : { first: b, last: a };
}

export function sameSpan(a: DaySpan | null, b: DaySpan | null): boolean {
  return a?.first === b?.first && a?.last === b?.last;
}

/** The count of days in a span. */
export function spanLength(span: DaySpan): number {
  return Math.round((utcOfDay(span.last) - utcOfDay(span.first)) / DAY_MS) + 1;
}
