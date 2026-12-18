// The window arithmetic of a run: the retention cut, the trailing start and the windows that a run
// counts again.
import { merged } from '../drivers/stats/postgres-write.mts';
import { DAY_MS, floorDay, floorHour, HOUR_MS, type StatWindow } from './types.mts';

export const earliest = (a: Date | null, b: Date | null): Date | null => (a === null ? b : b === null || a <= b ? a : b);
export const latest = (a: Date, b: Date | null): Date => (b === null || a >= b ? a : b);

/** The UTC midnight `retainedDays` before `now`. Null without retention. */
export function retentionCut(now: Date, retainedDays: number | null): Date | null {
  return retainedDays === null ? null : new Date(floorDay(now).getTime() - retainedDays * DAY_MS);
}

/**
 * Where a run starts to count again: `trailingHours` before the current UTC hour, or earlier, at
 * `trailingHours - 1` before the UTC hour of `oldestOpen`. A trigger marks only hours older than
 * that, measured from the start of the writing transaction.
 */
export function trailingStart(now: Date, trailingHours: number, oldestOpen: Date | null): Date {
  const plain = floorHour(now).getTime() - trailingHours * HOUR_MS;
  if (oldestOpen === null) return new Date(plain);
  return new Date(Math.min(plain, floorHour(oldestOpen).getTime() - (trailingHours - 1) * HOUR_MS));
}

/** One window per run of adjacent UTC hours in `hours`, inside `[from, to)`. */
export function hourWindows(hours: Iterable<Date>, from: Date, to: Date): StatWindow[] {
  const inside = [...hours].map(floorHour).filter((h) => h >= from && h < to);
  return merged(inside.map((h) => ({ from: h, to: new Date(h.getTime() + HOUR_MS) })));
}

/** `windows` merged, with every part before `cut` left out. */
export function afterCut(windows: readonly StatWindow[], cut: Date | null): StatWindow[] {
  const all = merged(windows);
  if (cut === null) return all;
  return all.flatMap((w) => (w.to <= cut ? [] : [{ from: latest(w.from, cut), to: w.to }]));
}
