// The time ranges of the console charts and tables, and the period before each one for a
// comparison. Days are UTC days, as the server counts them. Pure functions of a given `now`.

/** The ranges that `RangeSelect` offers by default, in its order. */
export const RANGES = ['today', 'yesterday', '7d', '30d', '90d', 'all'] as const;
export type ConsoleRange = (typeof RANGES)[number];

/** A span in milliseconds. `from` null: from the first record. */
export interface Span {
  from: number | null;
  to: number;
}

export interface RangeSpan extends Span {
  range: ConsoleRange;
  /** The period before, of the same length and ending at the same time of day. Null for `all`. */
  prior: Span | null;
}

const DAY = 24 * 3600_000;

/** The start of the UTC day of `ms`. */
export function startOfUtcDay(ms: number): number {
  return Math.floor(ms / DAY) * DAY;
}

/**
 * The span of a range at `now`, and its prior period. `today` runs from 00:00 UTC to now, and its
 * prior period is yesterday up to the same time. `7d` is the last 7 times 24 hours, and its prior
 * period the 7 times 24 hours before.
 */
export function rangeSpan(range: ConsoleRange, now: number): RangeSpan {
  const day = startOfUtcDay(now);
  switch (range) {
    case 'today':
      return { range, from: day, to: now, prior: { from: day - DAY, to: now - DAY } };
    case 'yesterday':
      return { range, from: day - DAY, to: day, prior: { from: day - 2 * DAY, to: day - DAY } };
    case 'all':
      return { range, from: null, to: now, prior: null };
    default: {
      const days = Number(range.slice(0, -1));
      return { range, from: now - days * DAY, to: now, prior: { from: now - 2 * days * DAY, to: now - days * DAY } };
    }
  }
}

/** True for a text that names a range of `RANGES`. */
export function isConsoleRange(value: unknown): value is ConsoleRange {
  return typeof value === 'string' && (RANGES as readonly string[]).includes(value);
}
