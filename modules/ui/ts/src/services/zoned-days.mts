// Days in a time zone. A day has 23, 24 or 25 hours where the clock changes, so a day never turns
// into an instant with a fixed count of milliseconds: the zone data of `Intl` gives each edge.
import { addDays, type CalendarDay, dayOfUtc, type DaySpan, utcOfDay } from './calendar-days.mts';

/** A range of time as two UTC instants in milliseconds since the epoch. `to` is outside the range. */
export interface InstantRange {
  from: number;
  to: number;
}

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const formats = new Map<string, Intl.DateTimeFormat>();

function formatOf(zone: string): Intl.DateTimeFormat {
  let format = formats.get(zone);
  if (format === undefined) {
    const two = '2-digit';
    format = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: two, day: two, hour: two, minute: two, second: two });
    formats.set(zone, format);
  }
  return format;
}

/** The clock on the wall of `zone` at `instant`, written as if it were UTC. */
function wallOf(instant: number, zone: string): number {
  const part: Record<string, number> = {};
  for (const { type, value } of formatOf(zone).formatToParts(instant)) part[type] = Number(value);
  return Date.UTC(part['year'] ?? 0, (part['month'] ?? 1) - 1, part['day'], part['hour'], part['minute'], part['second']);
}

/** The offset of `zone` from UTC at `instant`, in milliseconds. */
function offsetAt(instant: number, zone: string): number {
  return wallOf(instant, zone) - Math.floor(instant / 1000) * 1000;
}

/**
 * The instants that `wall` can name, with the offset of the day before and of the day after. Both
 * are equal on a day with no clock change. `exact` lists the ones whose clock shows `wall`.
 */
function candidates(wall: number, zone: string): { before: number; after: number; exact: number[] } {
  const before = wall - offsetAt(wall - DAY_MS, zone);
  const after = wall - offsetAt(wall + DAY_MS, zone);
  return { before, after, exact: [before, after].filter((at) => wallOf(at, zone) === wall) };
}

/** The day of `instant` in `zone`. */
export function dayOf(instant: number, zone: string): CalendarDay {
  return dayOfUtc(wallOf(instant, zone));
}

/** The minutes since midnight on the clock of `zone` at `instant`. */
export function minutesOf(instant: number, zone: string): number {
  const wall = wallOf(instant, zone);
  return Math.floor((wall - Math.floor(wall / DAY_MS) * DAY_MS) / MINUTE_MS);
}

/**
 * The instant of a day and a time of day in `zone`. A time that the clock shows twice gives the
 * first one. A time that the clock skips moves on by the length of the gap.
 */
export function instantOf(day: CalendarDay, minutes: number, zone: string): number {
  const { before, exact } = candidates(utcOfDay(day) + minutes * MINUTE_MS, zone);
  return exact.length === 0 ? before : Math.min(...exact);
}

/** The first instant of a day in `zone`. The day starts at the end of the gap when the clock skips midnight. */
export function startOfDay(day: CalendarDay, zone: string): number {
  const { before, after, exact } = candidates(utcOfDay(day), zone);
  if (exact.length > 0) return Math.min(...exact);
  let outside = Math.min(before, after);
  let inside = Math.max(before, after);
  while (inside - outside > 1000) {
    const middle = Math.floor((outside + inside) / 2000) * 1000;
    if (dayOf(middle, zone) < day) outside = middle;
    else inside = middle;
  }
  return inside;
}

/** The range from the start of the first day to the end of the last day in `zone`. */
export function rangeOfDays(span: DaySpan, zone: string): InstantRange {
  return { from: startOfDay(span.first, zone), to: startOfDay(addDays(span.last, 1), zone) };
}

/** The days that a range touches in `zone`. */
export function daysOfRange(range: InstantRange, zone: string): DaySpan {
  return { first: dayOf(range.from, zone), last: dayOf(Math.max(range.from, range.to - 1), zone) };
}

/** The offset of `zone` at `instant` as text: `UTC`, `UTC+1` or `UTC-3:30`. */
export function zoneOffset(instant: number, zone: string): string {
  const minutes = Math.round(offsetAt(instant, zone) / MINUTE_MS);
  if (minutes === 0) return 'UTC';
  const rest = Math.abs(minutes) % 60;
  const hours = Math.floor(Math.abs(minutes) / 60);
  return `UTC${minutes < 0 ? '-' : '+'}${hours}${rest === 0 ? '' : `:${String(rest).padStart(2, '0')}`}`;
}

/** The city of a zone name for a short label: `Berlin` for `Europe/Berlin`. */
export function zoneCity(zone: string): string {
  return zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ');
}
