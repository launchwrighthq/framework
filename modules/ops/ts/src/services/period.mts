import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * A calendar month in UTC. `start` is its first day. `end` is the day after its last day, or the
 * day after today for the running month, so no source asks a supplier about the future.
 * Both are `YYYY-MM-DD`; `end` is exclusive.
 */
export interface Period {
  month: string;
  start: string;
  end: string;
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY_MS = 86_400_000;

export const dayOf = (at: Date): string => at.toISOString().slice(0, 10);
export const midnight = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/** The month of a date, UTC: `2026-11`. */
export function monthOf(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/** The period of a `YYYY-MM` month. A bad month throws `ops.cost.period`. */
export function periodOf(month: string, now: Date): Period {
  const m = MONTH.exec(month);
  if (!m) {
    throw new LaunchwrightError('ops.cost.period', `"${month}" is not a month; use YYYY-MM`, { context: { month } });
  }
  const year = Number(m[1]);
  const index = Number(m[2]) - 1;
  const start = dayOf(new Date(Date.UTC(year, index, 1)));
  const next = dayOf(new Date(Date.UTC(year, index + 1, 1)));
  const tomorrow = dayOf(new Date(midnight(dayOf(now)).getTime() + DAY_MS));
  if (start >= tomorrow) {
    throw new LaunchwrightError('ops.cost.period', `${month} has not started`, { context: { month } });
  }
  return { month, start, end: next < tomorrow ? next : tomorrow };
}

/** The number of days in the period. */
export function daysIn(p: { start: string; end: string }): number {
  return Math.round((midnight(p.end).getTime() - midnight(p.start).getTime()) / DAY_MS);
}

/** The number of days of the whole calendar month. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** The overlap of [from, to) with the period, in milliseconds. `to` undefined means still running. */
export function overlapMs(p: Period, from: Date, to: Date | undefined): number {
  const lo = Math.max(from.getTime(), midnight(p.start).getTime());
  const hi = Math.min(to?.getTime() ?? Number.POSITIVE_INFINITY, midnight(p.end).getTime());
  return Math.max(0, hi - lo);
}
