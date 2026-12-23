// The figures and the words of a countdown. `Intl` gives the digits and the unit names, so the kit
// holds no word for them.

/** From this many days on, the pill shows the days. Under it, the hours run past a day. */
const DAYS_FROM = 2;

const UNITS = ['day', 'hour', 'minute', 'second'] as const;
export type CountdownUnit = (typeof UNITS)[number];

/** Whole days, hours, minutes and seconds of `seconds`. */
export function splitSeconds(seconds: number): Record<CountdownUnit, number> {
  return { day: Math.floor(seconds / 86_400), hour: Math.floor(seconds / 3600) % 24, minute: Math.floor(seconds / 60) % 60, second: seconds % 60 };
}

function digits(value: number, locale: string | undefined): string {
  return new Intl.NumberFormat(locale, { minimumIntegerDigits: 2, useGrouping: false }).format(value);
}

function unitFormat(unit: CountdownUnit, width: 'long' | 'narrow', locale: string | undefined): Intl.NumberFormat {
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: width });
}

/** The units on screen: a countdown under a day has no days. */
function unitsOf(left: Record<CountdownUnit, number>): readonly CountdownUnit[] {
  return left.day === 0 ? UNITS.slice(1) : UNITS;
}

export interface CountdownBox {
  unit: CountdownUnit;
  figure: string;
  /** The name of the unit in the plural form of the figure. */
  name: string;
}

export function countdownBoxes(seconds: number, locale: string | undefined): CountdownBox[] {
  const left = splitSeconds(seconds);
  return unitsOf(left).map((unit) => {
    const parts = unitFormat(unit, 'long', locale).formatToParts(left[unit]);
    const name = parts.filter((part) => part.type === 'unit').map((part) => part.value);
    return { unit, figure: digits(left[unit], locale), name: name.join(' ').trim() };
  });
}

export interface CountdownPill {
  /** The days with their short unit, or null under two days. */
  day: string | null;
  figures: string[];
  lastDay: boolean;
}

/** `2d 14:03` from two days on, and `47:59:07` under it. */
export function countdownPill(seconds: number, locale: string | undefined): CountdownPill {
  const { day, hour, minute, second } = splitSeconds(seconds);
  const run = day >= DAYS_FROM ? [hour, minute] : [day * 24 + hour, minute, second];
  return { day: day >= DAYS_FROM ? unitFormat('day', 'narrow', locale).format(day) : null, figures: run.map((value) => digits(value, locale)), lastDay: day === 0 };
}

/** The time left in words, such as `1 day, 2 hours, 3 minutes, 4 seconds`, after `label`. */
export function countdownWords(seconds: number, label: string | undefined, locale: string | undefined): string {
  const left = splitSeconds(seconds);
  const words = unitsOf(left)
    .map((unit) => unitFormat(unit, 'long', locale).format(left[unit]))
    .join(', ');
  return label ? `${label} ${words}` : words;
}
