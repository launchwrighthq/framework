// The ready ranges of a date range filter. A preset gives its days from today, so a saved preset
// moves on with the calendar and a custom range does not.
import { addDays, addMonths, type CalendarDay, type DaySpan, monthOf } from './calendar-days.mts';
import { dayOf, type InstantRange, rangeOfDays } from './zoned-days.mts';

export interface DateRangePreset {
  id: string;
  label: string;
  /** The days of the range on the day `today`. Null is no bound, such as "All time". */
  days: (today: CalendarDay) => DaySpan | null;
}

/** The value of a date range filter: two UTC instants, and the id of the preset that gave them. */
export interface DateRangeValue extends InstantRange {
  preset?: string | undefined;
}

/** The last `count` days with today. */
export const lastDays =
  (count: number) =>
  (today: CalendarDay): DaySpan => ({ first: addDays(today, 1 - count), last: today });

/** The days of the common presets. The caller gives the ids, the labels and the order. */
export const PRESET_DAYS = {
  today: lastDays(1),
  yesterday: (today: CalendarDay): DaySpan => ({ first: addDays(today, -1), last: addDays(today, -1) }),
  last7: lastDays(7),
  last30: lastDays(30),
  last90: lastDays(90),
  /** From the first of the month to today. */
  thisMonth: (today: CalendarDay): DaySpan => ({ first: monthOf(today), last: today }),
  lastMonth: (today: CalendarDay): DaySpan => ({ first: addMonths(monthOf(today), -1), last: addDays(monthOf(today), -1) }),
} as const;

/** The instants of a preset at `now` in `zone`, such as for a preset id from a URL. */
export function presetRange(preset: DateRangePreset, now: number, zone: string): InstantRange | null {
  const span = preset.days(dayOf(now, zone));
  return span === null ? null : rangeOfDays(span, zone);
}
