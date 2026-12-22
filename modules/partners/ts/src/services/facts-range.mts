// The ranges of the partner pages. The presets are UTC days: today, yesterday, the last 7 and 30
// days with today, and all time. A custom range is two UTC instants, `<fromISO>/<toISO>`.
import { z } from '@launchwrighthq/kernel';

export const RANGES = ['today', 'yesterday', '7d', '30d', 'all'] as const;
/** A custom range. The end is outside the range. */
export type CustomRange = `${string}/${string}`;
export type Range = (typeof RANGES)[number] | CustomRange;

/** The two instants of a custom range. */
export function customSpan(range: CustomRange): { from: Date; to: Date } {
  const cut = range.indexOf('/');
  return { from: new Date(range.slice(0, cut)), to: new Date(range.slice(cut + 1)) };
}

const customField = z.templateLiteral([z.iso.datetime(), '/', z.iso.datetime()]).refine((range) => {
  const { from, to } = customSpan(range);
  return from < to;
}, 'The end of a custom range is after its start.');

/** A query field of a range: a preset or a custom range. Default `30d`, the first range of each widget. */
export const rangeField = z.union([z.enum(RANGES), customField]).default('30d');

/** The window of a range: `from` inclusive, `to` exclusive. Null is open. */
export interface Window {
  from: Date | null;
  to: Date | null;
}

const DAY_MS = 86_400_000;

/** The window of a range at `now`. A custom range that still runs has an open end. */
export function rangeWindow(range: Range, now: Date): Window {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = (n: number): Date => new Date(midnight - n * DAY_MS);
  switch (range) {
    case 'today':
      return { from: days(0), to: null };
    case 'yesterday':
      return { from: days(1), to: days(0) };
    case '7d':
      return { from: days(6), to: null };
    case '30d':
      return { from: days(29), to: null };
    case 'all':
      return { from: null, to: null };
    default: {
      const { from, to } = customSpan(range);
      return { from, to: from < now && now < to ? null : to };
    }
  }
}
