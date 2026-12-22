// The day groups and the time texts of the timeline and the relative time. No DOM, no UI library.
import { timeOf } from './kit-rules.mts';

export interface TimeStyle {
  /** An IANA time zone. */
  timeZone: string;
  locale?: string | undefined;
}

/** The exact time: the full date, the seconds and the zone. */
export function exactTime(at: Date, { timeZone, locale }: TimeStyle): string {
  return at.toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short', timeZone });
}

/** The hour and the minute, for a row under a day head. */
export function clockTime(at: Date, { timeZone, locale }: TimeStyle): string {
  return at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone });
}

/** The days since the epoch of the calendar day of `ms` in `timeZone`. */
function dayNumber(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(ms);
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(read('year'), read('month') - 1, read('day')) / 86_400_000;
}

/** "Today, 22 Dec" for a day next to today, else "1 Dec 2026". The words come from the locale. */
export function dayLabel(ms: number, now: number, { timeZone, locale }: TimeStyle): string {
  const away = dayNumber(ms, timeZone) - dayNumber(now, timeZone);
  const near = Math.abs(away) <= 1;
  const date = new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone, ...(near ? {} : { year: 'numeric' }) });
  if (!near) return date;
  const word = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(away, 'day');
  return `${word.charAt(0).toLocaleUpperCase(locale)}${word.slice(1)}, ${date}`;
}

export interface DayGroup<E> {
  label: string;
  events: E[];
}

/** One group per run of events on one calendar day of the zone, in the order given. */
export function groupByDay<E extends { at: string | number | Date }>(events: readonly E[], now: number, style: TimeStyle): DayGroup<E>[] {
  const groups: DayGroup<E>[] = [];
  let last: number | undefined;
  for (const event of events) {
    const ms = timeOf(event.at);
    const day = dayNumber(ms, style.timeZone);
    if (day !== last) groups.push({ label: dayLabel(ms, now, style), events: [] });
    groups.at(-1)?.events.push(event);
    last = day;
  }
  return groups;
}
