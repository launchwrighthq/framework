// The value and time words of the console charts, and the axis steps. A chart takes the caller's
// formats; without one, a time reads in the console time zone of the operator.
import { useLocale, useTimeZone } from '@launchwrighthq/ui/react';
import { useMemo } from 'react';
import { type ChartRow, valueOf } from './chart-geometry.mts';

export type ValueFormat = (value: number) => string;
export type TimeFormat = (at: string | number) => string;

/** A count in the number format of the reader. */
export const defaultValue: ValueFormat = (v) => new Intl.NumberFormat().format(v);

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The words of a time on the axis: a `YYYY-MM-DD` day reads as that UTC day, an epoch number or a
 * full ISO time reads as date and time in `timeZone`, and any other text stays as it is.
 */
export function timeText(at: string | number, timeZone: string, locale?: string): string {
  if (typeof at === 'string' && DAY_ONLY.test(at)) return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.parse(at));
  const ms = typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(ms) || (typeof at === 'string' && !at.includes('T'))) return String(at);
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(ms);
}

/** The caller's time format, else `timeText` in the console time zone. */
export function useTimeFormat(formatTime: TimeFormat | undefined): TimeFormat {
  const timeZone = useTimeZone();
  const locale = useLocale();
  return useMemo(() => formatTime ?? ((at) => timeText(at, timeZone, locale)), [formatTime, timeZone, locale]);
}

/** The short words of a time under the axis: a day with no year, or a day and a time of day. */
export function tickText(at: string | number, timeZone: string, locale?: string): string {
  if (typeof at === 'string' && DAY_ONLY.test(at)) return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(Date.parse(at));
  const ms = typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(ms) || (typeof at === 'string' && !at.includes('T'))) return String(at);
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone }).format(ms);
}

/** The axis words: `formatTick`, else the caller's `formatTime`, else `tickText` in the console time zone. */
export function useTickFormat(formatTick: TimeFormat | undefined, formatTime: TimeFormat | undefined): TimeFormat {
  const timeZone = useTimeZone();
  const locale = useLocale();
  return useMemo(() => formatTick ?? formatTime ?? ((at) => tickText(at, timeZone, locale)), [formatTick, formatTime, timeZone, locale]);
}

/** Round grid values from 0 that reach `top` in about `steps` steps: 0, 200, 400, 600 for 510 and 4. */
export function axisTicks(top: number, steps: number): number[] {
  if (top <= 0 || steps < 1) return [0, 1];
  const raw = top / steps;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => raw <= m * mag) ?? 10) * mag;
  const out = [0];
  while ((out.at(-1) as number) < top) out.push(Math.round(out.length * step * 1e6) / 1e6);
  return out;
}

/** The indexes of `count` rows spread evenly from the first row to the last. */
export function spread(length: number, count: number): number[] {
  if (length === 0) return [];
  const n = Math.min(length, Math.max(1, count));
  if (n === 1) return [0];
  return [...new Set(Array.from({ length: n }, (_, i) => Math.round((i * (length - 1)) / (n - 1))))];
}

/** True when every drawn value is whole, so the value axis never ticks at 0.5 and prints "0" twice. */
export function wholeValued(rows: readonly ChartRow[], keys: readonly string[]): boolean {
  return rows.every((row) => keys.every((key) => Number.isInteger(valueOf(row, key) ?? 0)));
}
