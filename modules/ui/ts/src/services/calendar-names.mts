// The names of the calendar in a locale: months, weekdays and the first day of the week. `Intl`
// gives each one. The calendar is Gregorian with Latin digits in every locale, as the grid is.
import { type CalendarDay, utcOfDay } from './calendar-days.mts';

/** One weekday for a column head. */
export interface WeekdayName {
  short: string;
  long: string;
}

export interface CalendarNames {
  /** The first weekday, from 1 (Monday) to 7 (Sunday). */
  weekStart: number;
  /** The seven weekdays from the first day of the week. */
  weekdays: WeekdayName[];
  /** A month and its year, such as `December 2026`. */
  monthTitle: (month: CalendarDay) => string;
  /** A day in full with its weekday, for a screen reader. */
  dayLabel: (day: CalendarDay) => string;
}

// The regions whose week starts on Sunday or Saturday (CLDR week data), for a runtime whose
// `Intl.Locale` has no week data. The Maldives start on Friday, and every other region on Monday.
const SUNDAY =
  'AG AS BD BR BS BT BW BZ CA CO DM DO ET GT GU HK HN ID IL IN JM JP KE KH KR LA MH MM MO MT MX MZ NI NP PA PE PH PK PR PT PY SA SG SV TH TT TW UM US VE VI WS YE ZA ZW'.split(' ');
const SATURDAY = 'AF BH DJ DZ EG IQ IR JO KW LY OM QA SD SY'.split(' ');

interface WeekLocale {
  getWeekInfo?: () => { firstDay: number };
  weekInfo?: { firstDay: number };
}

/** The locale that `Intl` uses for `locale`. */
export function resolvedLocale(locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale).resolvedOptions().locale;
}

/** The first weekday of a region from the table of this file. */
export function regionWeekStart(region: string | undefined): number {
  if (region === undefined) return 1;
  if (region === 'MV') return 5;
  if (SUNDAY.includes(region)) return 7;
  return SATURDAY.includes(region) ? 6 : 1;
}

/**
 * The first weekday of a locale, from 1 (Monday) to 7 (Sunday). It reads the asked locale, because
 * the resolved one loses the region that a runtime has no names for: `en-EG` can resolve to `en`.
 */
export function weekStartOf(locale: string | undefined): number {
  const known: Intl.Locale & WeekLocale = new Intl.Locale(locale ?? resolvedLocale(undefined));
  const info = known.getWeekInfo?.() ?? known.weekInfo;
  return info?.firstDay ?? regionWeekStart(known.maximize().region);
}

/** A date format of the Gregorian calendar with Latin digits, for days at UTC midnight. */
export function dayFormat(locale: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, { ...options, calendar: 'gregory', numberingSystem: 'latn', timeZone: 'UTC' });
}

/**
 * The column heads of the seven weekdays. Two letters when they tell the days apart, else the
 * short names, else the narrow names when a short name does not fit a 36 px column.
 */
function columnHeads(locale: string | undefined, days: readonly number[]): string[] {
  const format = dayFormat(locale, { weekday: 'short' });
  const short = days.map((ms) => format.format(ms).replace(/\.$/, ''));
  const letters = short.map((name) => Array.from(name).slice(0, 2).join(''));
  if (new Set(letters).size === 7) return letters;
  const narrow = dayFormat(locale, { weekday: 'narrow' });
  return short.every((name) => name.length <= 5) ? short : days.map((ms) => narrow.format(ms));
}

const cache = new Map<string, CalendarNames>();

/** The calendar names of a locale. Undefined gives the locale of the runtime. */
export function calendarNames(locale: string | undefined): CalendarNames {
  const key = locale ?? resolvedLocale(undefined);
  const known = cache.get(key);
  if (known !== undefined) return known;
  const weekStart = weekStartOf(locale);
  // The first of January 2024 is a Monday.
  const days = Array.from({ length: 7 }, (_, i) => Date.UTC(2024, 0, weekStart + i));
  const heads = columnHeads(locale, days);
  const long = dayFormat(locale, { weekday: 'long' });
  const title = dayFormat(locale, { month: 'long', year: 'numeric' });
  const label = dayFormat(locale, { dateStyle: 'full' });
  const names: CalendarNames = {
    weekStart,
    weekdays: days.map((ms, i) => ({ short: heads[i] ?? '', long: long.format(ms) })),
    monthTitle: (month) => title.format(utcOfDay(month)),
    dayLabel: (day) => label.format(utcOfDay(day)),
  };
  cache.set(key, names);
  return names;
}
