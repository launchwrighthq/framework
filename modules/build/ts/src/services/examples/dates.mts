// The dates of recorded API answers: one offset moves them all, so the newest is the record time and
// the gaps between records stay. A JSON string that is a whole ISO 8601 date-time counts as a date.

/** `2026-12-15T10:00Z`, `2026-12-15T10:00:00.123Z` or `2026-12-15T10:00:00+03:00`. */
const DATE_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/;

/** The text that `normaliseDates` puts in place of each date-time. */
export const DATE_MARK = '<date-time>';

interface DateParts {
  ms: number;
  /** True when the text holds seconds. */
  seconds: boolean;
  /** The count of fraction digits of the seconds. */
  fraction: number;
  zone: string;
}

function zoneMinutes(zone: string): number {
  if (zone === 'Z') return 0;
  const sign = zone.startsWith('-') ? -1 : 1;
  return sign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6)));
}

function parseDateTime(text: string): DateParts | null {
  const m = DATE_TIME.exec(text);
  if (m === null) return null;
  const [, minute, seconds, fraction, zone] = m as unknown as [string, string, string | undefined, string | undefined, string];
  const millis = (fraction ?? '').padEnd(3, '0').slice(0, 3);
  const ms = Date.parse(`${minute}:${seconds ?? '00'}.${millis}${zone}`);
  if (Number.isNaN(ms)) return null;
  return { ms, seconds: seconds !== undefined, fraction: fraction?.length ?? 0, zone };
}

/** `ms` in the form of `like`: the same zone, and seconds and fraction digits only when `like` has them. */
function formatLike(ms: number, like: DateParts): string {
  const local = new Date(ms + zoneMinutes(like.zone) * 60_000).toISOString();
  let text = local.slice(0, 16);
  if (like.seconds) text += local.slice(16, 19);
  if (like.fraction > 0) text += `.${local.slice(20, 23).padEnd(like.fraction, '0').slice(0, like.fraction)}`;
  return text + like.zone;
}

/** A copy of the JSON value `value` with `fn` applied to each string, keys excluded. */
function mapStrings(value: unknown, fn: (text: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  return value;
}

/** The newest date-time in the JSON values, as epoch milliseconds, or null when they hold none. */
export function newestDate(values: readonly unknown[]): number | null {
  let newest: number | null = null;
  for (const value of values) {
    mapStrings(value, (text) => {
      const parts = parseDateTime(text);
      if (parts !== null && (newest === null || parts.ms > newest)) newest = parts.ms;
      return text;
    });
  }
  return newest;
}

/**
 * Copies of the JSON values with each date-time moved by one offset, so the newest equals `now`
 * (epoch milliseconds, cut to whole seconds). Each date keeps its zone and its precision.
 */
export function shiftDates(values: readonly unknown[], now: number): unknown[] {
  const newest = newestDate(values);
  if (newest === null) return [...values];
  const offset = Math.floor(now / 1000) * 1000 - newest;
  return values.map((value) =>
    mapStrings(value, (text) => {
      const parts = parseDateTime(text);
      return parts === null ? text : formatLike(parts.ms + offset, parts);
    }),
  );
}

/** A copy of the JSON value with each date-time replaced by `DATE_MARK`, for a comparison that ignores the record time. */
export function normaliseDates(value: unknown): unknown {
  return mapStrings(value, (text) => (parseDateTime(text) === null ? text : DATE_MARK));
}
