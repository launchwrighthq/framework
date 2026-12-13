// The ranges of the audience cards, as UTC windows with the grain of their chart.

export const RANGES = ['today', 'yesterday', '7d', '30d', 'all'] as const;
export type AudienceRange = (typeof RANGES)[number];

const DAY_MS = 86_400_000;
/** The range a card starts on when the config offers it. */
const PREFERRED: AudienceRange = '30d';

/** The ranges that config `audience.ranges` offers, in its order, and the range each card starts on. */
export interface AudienceOptions {
  ranges: AudienceRange[];
  defaultRange: AudienceRange;
}

/** The options of `ranges`, which the config keeps at one range or more: 30d when offered, else the first range. */
export function rangeOptions(ranges: readonly AudienceRange[]): AudienceOptions {
  return { ranges: [...ranges], defaultRange: ranges.includes(PREFERRED) ? PREFERRED : (ranges[0] ?? PREFERRED) };
}

/** `[from, to)` and the grain of the per-time chart: one bar per hour for one day, else per day. */
export interface RangeWindow {
  from: Date;
  to: Date;
  grain: 'hour' | 'day';
}

/** The UTC midnight at or before `at`. */
export function dayStart(at: Date): Date {
  return new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);
}

/**
 * The window of `range` at `now`. `today` is the UTC day so far, `yesterday` the UTC day before,
 * `7d` and `30d` end now and start at a UTC midnight, `all` starts at `first` (the earliest fact),
 * or at today's midnight when there is none.
 */
export function rangeWindow(range: AudienceRange, now: Date, first: Date | null = null): RangeWindow {
  const today = dayStart(now);
  switch (range) {
    case 'today':
      return { from: today, to: now, grain: 'hour' };
    case 'yesterday':
      return { from: new Date(today.getTime() - DAY_MS), to: today, grain: 'hour' };
    case '7d':
      return { from: new Date(today.getTime() - 6 * DAY_MS), to: now, grain: 'day' };
    case '30d':
      return { from: new Date(today.getTime() - 29 * DAY_MS), to: now, grain: 'day' };
    case 'all':
      return { from: first === null ? today : dayStart(first), to: now, grain: 'day' };
  }
}
