// The time ranges of the console charts and tables, and the period before each one for a
// comparison. The days of a preset are UTC days, as the server counts them. A custom range holds
// its two instants. Pure functions of a given `now`.

/** The ranges that `RangeSelect` offers by default, in its order. */
export const RANGES = ['today', 'yesterday', '7d', '30d', '90d', 'all'] as const;
/** A range that moves on with the clock. */
export type RangePreset = (typeof RANGES)[number];
/** Two UTC instants as one text, `<fromISO>/<toISO>`. The end is outside the range. */
export type CustomRange = `${string}/${string}`;
/** A preset, or a custom range. Both are one text, so a URL and a preference keep either. */
export type ConsoleRange = RangePreset | CustomRange;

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
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/** The start of the UTC day of `ms`. */
export function startOfUtcDay(ms: number): number {
  return Math.floor(ms / DAY) * DAY;
}

/** The milliseconds of an ISO instant in UTC. Null for another text and for a day that no month has. */
function instantMs(text: string): number | null {
  if (!INSTANT.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 19) !== text.slice(0, 19) ? null : ms;
}

/** The custom range of two instants in milliseconds. `to` is outside the range and after `from`. */
export function customRange(from: number, to: number): CustomRange {
  if (!(from < to)) throw new RangeError(`A custom range ends after its start: got from ${from} and to ${to}.`);
  return `${new Date(from).toISOString()}/${new Date(to).toISOString()}`;
}

/** The two instants of a custom range in milliseconds. Null for a preset and for any other text. */
export function customSpan(value: unknown): { from: number; to: number } | null {
  if (typeof value !== 'string') return null;
  const [first = '', last = '', ...rest] = value.split('/');
  const from = instantMs(first);
  const to = instantMs(last);
  return rest.length > 0 || from === null || to === null || from >= to ? null : { from, to };
}

/** True for a custom range: two UTC instants in order. */
export function isCustomRange(value: unknown): value is CustomRange {
  return customSpan(value) !== null;
}

/**
 * The span of a custom range, up to `now` while it still runs. The prior period has the same
 * length and ends at the same point of its own range, so a running range compares like with like.
 */
function spanOfCustom(range: CustomRange, now: number): RangeSpan {
  const span = customSpan(range);
  if (span === null) throw new RangeError(`"${range}" is no console range. Use a preset or <fromISO>/<toISO>.`);
  const { from } = span;
  const to = from < now && now < span.to ? now : span.to;
  const length = span.to - from;
  return { range, from, to, prior: { from: from - length, to: to - length } };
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
    case '7d':
    case '30d':
    case '90d': {
      const days = Number(range.slice(0, -1));
      return { range, from: now - days * DAY, to: now, prior: { from: now - 2 * days * DAY, to: now - days * DAY } };
    }
    default:
      return spanOfCustom(range, now);
  }
}

/** True for a text that names a range of `RANGES`. */
export function isRangePreset(value: unknown): value is RangePreset {
  return typeof value === 'string' && (RANGES as readonly string[]).includes(value);
}

/** True for a preset of `RANGES` and for a custom range. */
export function isConsoleRange(value: unknown): value is ConsoleRange {
  return isRangePreset(value) || isCustomRange(value);
}
