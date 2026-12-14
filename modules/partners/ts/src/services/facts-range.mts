// The ranges of the partner pages, in UTC days: today, yesterday, the last 7 and 30 days with
// today, and all time.
import { z } from '@launchwrighthq/kernel';

export const RANGES = ['today', 'yesterday', '7d', '30d', 'all'] as const;
export type Range = (typeof RANGES)[number];

/** A query field of a range. Default `30d`, the first range of each widget. */
export const rangeField = z.enum(RANGES).default('30d');

/** The window of a range: `from` inclusive, `to` exclusive. Null is open. */
export interface Window {
  from: Date | null;
  to: Date | null;
}

const DAY_MS = 86_400_000;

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
  }
}
