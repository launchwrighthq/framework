// A date as text in the shape of a locale: the text of a date field, its placeholder, and the
// parser of a typed date with an optional time.
import { type CalendarDay, daysInMonth, type DaySpan, makeDay, utcOfDay } from './calendar-days.mts';
import { dayFormat, resolvedLocale } from './calendar-names.mts';
import type { DateWords } from './date-words.mts';

/** Why a typed text is no allowed date. */
export type DateFault =
  /** The text has no date in the shape of the locale. */
  | { kind: 'shape' }
  /** The month has fewer days. `month` names the month by its first day. */
  | { kind: 'days'; month: CalendarDay; days: number }
  | { kind: 'time' }
  | { kind: 'min'; day: CalendarDay }
  | { kind: 'max'; day: CalendarDay };

/** The day and the minutes since midnight of a typed text. `minutes` is null when the text has no time. */
export type ParsedDate = { day: CalendarDay; minutes: number | null } | { fault: DateFault };

export interface ParseDateOptions {
  locale?: string | undefined;
  /** Reads a time after the date. Without it a time is a fault. */
  withTime?: boolean | undefined;
  min?: CalendarDay | undefined;
  max?: CalendarDay | undefined;
}

type Field = 'day' | 'month' | 'year';
const TIME = /[\s,T]+(\d{1,2}):(\d{2})(?:\s*([ap])\.?\s?m\.?)?$/i;
const SHAPE: Record<Field, string> = { day: 'DD', month: 'MM', year: 'YYYY' };
const isField = (type: string): type is Field => type === 'day' || type === 'month' || type === 'year';

const numericParts = (locale: string | undefined): Intl.DateTimeFormatPart[] =>
  dayFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(utcOfDay('2026-12-15'));

/** The shape of a typed date in a locale, such as `DD.MM.YYYY`. */
export function dateShape(locale: string | undefined): string {
  return numericParts(locale)
    .map(({ type, value }) => (isField(type) ? SHAPE[type] : value))
    .join('')
    .replace(/\p{Cf}/gu, '')
    .replace(/[^DMY]+$/, '');
}

/** A day as the text of a date field, such as `15 Dec 2026`. */
export function formatDay(day: CalendarDay, locale: string | undefined): string {
  return dayFormat(locale, { dateStyle: 'medium' }).format(utcOfDay(day));
}

/** A count from 0 to 99 with two digits. */
export const twoDigits = (value: number): string => String(value).padStart(2, '0');

/** Minutes since midnight as `09:30`. */
export function formatMinutes(minutes: number): string {
  return `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;
}

/** The texts of the two ends of a span, or one text for one day. The first end drops a year that both ends share. */
export function spanTexts(span: DaySpan, locale: string | undefined): [string] | [string, string] {
  const full = dayFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const last = full.format(utcOfDay(span.last));
  if (span.first === span.last) return [last];
  const first = span.first.slice(0, 4) === span.last.slice(0, 4) ? dayFormat(locale, { day: 'numeric', month: 'short' }) : full;
  return [first.format(utcOfDay(span.first)), last];
}

/** Lower case with no dot and no format character, so `Dez.` and `dez` are one name. */
const plain = (text: string, locale: string): string => text.toLocaleLowerCase(locale).replace(/[.\p{Cf}]/gu, '');

const monthNames = new Map<string, string[][]>();

/** The long and short names of the twelve months, alone and beside a day. */
function namesOfMonths(locale: string): string[][] {
  const known = monthNames.get(locale);
  if (known !== undefined) return known;
  const formats = (['long', 'short'] as const).flatMap((month) => [dayFormat(locale, { month }), dayFormat(locale, { day: 'numeric', month })]);
  const names = Array.from({ length: 12 }, (_, i) =>
    formats.map((format) => plain(format.formatToParts(Date.UTC(2026, i, 1)).find((part) => part.type === 'month')?.value ?? '', locale)).filter((name) => /\p{L}/u.test(name)),
  );
  monthNames.set(locale, names);
  return names;
}

/** The month from 1 to 12 that a word names: in full, by its first letters, or after a prefix. */
function monthOfWord(word: string, names: readonly string[][]): number | null {
  const pick = (test: (name: string) => boolean): number | null => {
    const found = names.flatMap((list, i) => (list.some(test) ? [i + 1] : []));
    return found.length === 1 ? (found[0] ?? null) : null;
  };
  const whole = pick((name) => name === word);
  if (whole !== null || word.length < 3) return whole;
  return pick((name) => name.startsWith(word)) ?? pick((name) => name.length >= 3 && word.endsWith(name));
}

function namedMonth(text: string, locale: string): number | null {
  const names = namesOfMonths(locale);
  for (const word of plain(text, locale).match(/[\p{L}\p{M}׳'’]+/gu) ?? []) {
    const month = monthOfWord(word, names);
    if (month !== null) return month;
  }
  return null;
}

/** The numbers of the text as fields. Null when their count or their order fits no date. */
function readFields(text: string, locale: string): Record<Field, string> | null {
  const numbers = text.match(/\d+/g) ?? [];
  const [a = '', b = '', c = ''] = numbers;
  if (numbers.length === 2) {
    const month = namedMonth(text, locale);
    if (month === null) return null;
    return a.length > 2 ? { year: a, month: String(month), day: b } : { day: a, month: String(month), year: b };
  }
  if (numbers.length !== 3) return null;
  if (a.length === 4) return { year: a, month: b, day: c };
  const order = numericParts(locale).flatMap(({ type }) => (isField(type) ? [type] : []));
  // A year of four digits at the end contradicts a locale that writes the year first.
  if (order[0] === 'year' && c.length === 4) return null;
  return Object.fromEntries(order.map((field, i) => [field, numbers[i] ?? ''])) as Record<Field, string>;
}

function readTime(match: RegExpMatchArray): number | null {
  const [, hourText = '', minuteText = '', half] = match;
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (minute > 59 || hour > 23 || (half !== undefined && (hour < 1 || hour > 12))) return null;
  if (half === undefined) return hour * 60 + minute;
  return ((hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0)) * 60 + minute;
}

function readDay(text: string, options: ParseDateOptions): CalendarDay | DateFault {
  const fields = readFields(text, resolvedLocale(options.locale));
  if (fields === null || !/^(\d\d|\d{4})$/.test(fields.year)) return { kind: 'shape' };
  const year = Number(fields.year) + (fields.year.length === 2 ? 2000 : 0);
  const month = Number(fields.month);
  const date = Number(fields.day);
  if (year < 1 || month < 1 || month > 12 || date < 1 || date > 99) return { kind: 'shape' };
  const days = daysInMonth(year, month);
  if (date > days) return { kind: 'days', month: makeDay(year, month, 1), days };
  const day = makeDay(year, month, date);
  if (options.min !== undefined && day < options.min) return { kind: 'min', day: options.min };
  if (options.max !== undefined && day > options.max) return { kind: 'max', day: options.max };
  return day;
}

/**
 * Reads a typed date: the numbers in the order of the locale with any separator, a month by name,
 * or `YYYY-MM-DD` in every locale. A year of two digits is after 2000. The time is `9:30`, `21:05`
 * or `9:05 pm`.
 */
export function parseDateText(text: string, options: ParseDateOptions = {}): ParsedDate {
  const typed = text.replace(/\p{Cf}/gu, '').trim();
  const time = options.withTime ? typed.match(TIME) : null;
  const day = readDay(time ? typed.slice(0, time.index) : typed, options);
  if (typeof day !== 'string') return { fault: day };
  if (time === null) return { day, minutes: null };
  const minutes = readTime(time);
  return minutes === null ? { fault: { kind: 'time' } } : { day, minutes };
}

/** The sentence for a fault in the words of the kit. */
export function faultText(fault: DateFault, words: DateWords, locale: string | undefined): string {
  switch (fault.kind) {
    case 'days':
      return words.monthHasDays(dayFormat(locale, { month: 'long', year: 'numeric' }).format(utcOfDay(fault.month)), fault.days);
    case 'time':
      return words.timeShape;
    case 'min':
      return words.dateFrom(formatDay(fault.day, locale));
    case 'max':
      return words.dateUntil(formatDay(fault.day, locale));
    default:
      return words.dateShape(dateShape(locale));
  }
}
