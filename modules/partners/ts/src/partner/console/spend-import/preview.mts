// The wire shapes between the spend import and the server: the input of the spend preview, its
// answer, and the result that Save writes. The browser sends whole minor units in the currency of
// the file, and the server converts each day at the rate of that day.
import { minorOf, nanoOf } from './amount.mts';
import { type ImportReading, localState, type SpendDayState, type SpendImportTarget } from './review.mts';
import type { ReportTable } from './types.mts';

/** One day of spend in its own currency, as the campaign service takes it. */
export interface SpendEntryInput {
  day: string;
  /** ISO 4217 or a crypto ticker of the fx list, upper case. */
  currency: string;
  /** Whole minor units: cents of EUR, nanotons of TON. */
  amountMinor: number;
}

/** The input of the spend preview. A campaign that is not created yet names its days. */
export interface SpendPreviewInput {
  days: SpendEntryInput[];
  startsOn?: string;
  endsOn?: string | null;
}

/** One converted day. `usdMinor` is null when no rate exists on the day or before it. */
export interface SpendPreviewDay extends SpendEntryInput {
  state: SpendDayState;
  usdMinor: number | null;
  /** USD for one unit, as a decimal string, and the day of that rate. */
  rate: string | null;
  rateDay: string | null;
}

/** The days in the order asked. */
export interface SpendPreview {
  days: SpendPreviewDay[];
}

/** What Save writes: the chosen days, or the total of a report with no days as an even figure. */
export type SpendImportResult = { kind: 'daily'; days: SpendEntryInput[] } | { kind: 'even'; currency: string; amountMinor: number };

/** The decimals of the minor unit of a currency, from the fx list: 2 for EUR, 9 for TON. */
export type DigitsOf = (currency: string) => number;

export type ImportRefusal = 'no_rate' | 'too_large';

/** One row of the day table: the amount of the file, the USD of the server and the tick. */
export interface ImportDay {
  day: string;
  amount: string | null;
  amountMinor: number | null;
  state: SpendDayState;
  /** Null until the answer for these days arrives, or with a refusal. */
  usdMinor: number | null;
  rate: string | null;
  rateDay: string | null;
  refusal: ImportRefusal | null;
  /** Null on a day after today, which never saves. */
  ticked: boolean | null;
}

/** The day whose rate converts a report with no days: the last day of its period, never after today. */
export const rateDayOf = (table: ReportTable, today: string): string => (table.periodEnd !== undefined && table.periodEnd < today ? table.periodEnd : today);

const minorOfDay = (amount: string | null, currency: string | null, digitsOf: DigitsOf): number | null =>
  amount === null || currency === null || amount.startsWith('-') ? null : minorOf(amount, digitsOf(currency));

/**
 * The preview input of a reading: every day whose amount reads, is not negative and fits a safe
 * integer, so that a day still to fill in holds Save and is never dropped in silence. A report with
 * no days sends its total as `rateDay`. Null while the currency is open or nothing reads.
 */
export function spendPreviewInput(reading: ImportReading, target: SpendImportTarget, rateDay: string, digitsOf: DigitsOf): SpendPreviewInput | null {
  const { currency } = reading;
  if (currency === null) return null;
  const amounts = reading.noDays ? [{ day: rateDay, amount: reading.total }] : reading.days;
  const days = amounts.flatMap((d) => {
    const amountMinor = minorOfDay(d.amount, currency, digitsOf);
    return amountMinor === null ? [] : [{ day: d.day, currency, amountMinor }];
  });
  if (days.length === 0) return null;
  return { days, ...(target.id === null ? { startsOn: target.startsOn, endsOn: target.endsOn } : {}) };
}

export interface DayContext {
  target: SpendImportTarget;
  today: string;
  digitsOf: DigitsOf;
  /** The ticks of the partner by day. An untouched day inside the campaign starts ticked. */
  ticks: Readonly<Record<string, boolean>>;
  answer: SpendPreview | null;
}

/** The days of the table: the answer of the server where it has come, the local state before it. */
export function importDays(reading: ImportReading, context: DayContext): ImportDay[] {
  const { target, today, digitsOf, ticks, answer } = context;
  const byDay = new Map(answer?.days.map((d) => [d.day, d]));
  return reading.days.map((d) => {
    const converted = byDay.get(d.day);
    const state = converted?.state ?? localState(d.day, target, today);
    const amountMinor = minorOfDay(d.amount, reading.currency, digitsOf);
    const tooLarge = d.amount !== null && reading.currency !== null && !d.amount.startsWith('-') && amountMinor === null;
    const refusal: ImportRefusal | null = tooLarge ? 'too_large' : converted !== undefined && converted.usdMinor === null ? 'no_rate' : null;
    return {
      day: d.day,
      amount: d.amount,
      amountMinor,
      state,
      usdMinor: converted?.usdMinor ?? null,
      rate: converted?.rate ?? null,
      rateDay: converted?.rateDay ?? null,
      refusal,
      ticked: state === 'future' ? null : (ticks[d.day] ?? state === 'inside'),
    };
  });
}

/**
 * What Save sends: the ticked days oldest first, in the currency of the file. The server moves the
 * start and the end of the campaign to hold them. Null while a ticked day has no minor amount.
 */
export function importResult(days: readonly ImportDay[], currency: string | null): SpendImportResult | null {
  if (currency === null) return null;
  const ticked = days.filter((d) => d.ticked === true).sort((a, b) => a.day.localeCompare(b.day));
  if (ticked.length === 0 || ticked.some((d) => d.amountMinor === null)) return null;
  return { kind: 'daily', days: ticked.map((d) => ({ day: d.day, currency, amountMinor: d.amountMinor ?? 0 })) };
}

/** What Save sends for a report with no days: its total as the even figure of the campaign. */
export function evenResult(reading: ImportReading, digitsOf: DigitsOf): SpendImportResult | null {
  const amountMinor = minorOfDay(reading.total, reading.currency, digitsOf);
  return amountMinor === null || reading.currency === null ? null : { kind: 'even', currency: reading.currency, amountMinor };
}

/** The part of the converted total that one name holds, in proportion to its amount. */
export function shareOf(amount: string | null, total: string | null, usdMinor: number | null): number | null {
  if (amount === null || total === null || usdMinor === null) return null;
  const whole = nanoOf(total);
  return whole === 0n ? 0 : Math.round((usdMinor * Number(nanoOf(amount))) / Number(whole));
}
