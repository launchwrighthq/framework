// The calendar of the date field: plain `YYYY-MM-DD` days in UTC, so the grid never moves with
// the time zone of the browser. Weeks start on Monday.

/** A calendar month: the year and the month from 1 to 12. */
export interface CalendarMonth {
  year: number;
  month: number;
}

export interface CalendarDay {
  /** `YYYY-MM-DD`. */
  date: string;
  day: number;
  /** False for the days of the months before and after, which fill the first and the last week. */
  inMonth: boolean;
}

const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

const pad = (n: number): string => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of a UTC time in milliseconds. */
export function isoDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The day and the `HH:mm` time of a field value, or null for a value that is not `YYYY-MM-DD` with an optional `THH:mm`. */
export function splitDateValue(value: string): { date: string; time: string | null } | null {
  const [date = '', time] = value.split('T');
  const match = DATE.exec(date);
  if (match === null) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (isoDay(ms) !== date) return null;
  if (time === undefined) return { date, time: null };
  const hm = time.slice(0, 5);
  return TIME.test(hm) ? { date, time: hm } : null;
}

/** The month of a `YYYY-MM-DD` day. */
export function monthOf(date: string): CalendarMonth {
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}

/** The month `delta` months after `month`. */
export function shiftMonth(month: CalendarMonth, delta: number): CalendarMonth {
  const index = month.year * 12 + (month.month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The days of the weeks that hold `month`, Monday first: 28 to 42 days. */
export function monthGrid(month: CalendarMonth): CalendarDay[] {
  const first = Date.UTC(month.year, month.month - 1, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(month.year, month.month, 0)).getUTCDate();
  const weeks = Math.ceil((lead + length) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const ms = first + (i - lead) * DAY_MS;
    const d = new Date(ms);
    return { date: isoDay(ms), day: d.getUTCDate(), inMonth: d.getUTCMonth() === month.month - 1 };
  });
}
