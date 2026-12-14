// The amount reader: the text of a cell to an exact decimal, with the currency that its symbol names.
// Sums run in billionths as bigint, so no float rounding reaches a total.

/** Longest first, so that `R$` reads before `$`. */
const SYMBOLS: readonly (readonly [string, string])[] = [
  ['R$', 'BRL'],
  ['$', 'USD'],
  ['€', 'EUR'],
  ['£', 'GBP'],
  ['₽', 'RUB'],
  ['₹', 'INR'],
  ['₺', 'TRY'],
];

const SPACES = /[\s\u00a0\u202f\u2009']/g;
const BLANK = new Set(['', '-', '\u2013', '\u2014']);

/** The most places that an amount keeps. */
const PLACES = 9;
const SCALE = 10n ** BigInt(PLACES);
/** The most whole digits that the spend preview takes. */
export const MAX_WHOLE_DIGITS = 12;

export type DecimalMark = '.' | ',';

export interface ParsedAmount {
  /** An exact decimal with two to nine places: `12.50`, `3.81361`, `-3.20`. */
  amount: string;
  symbolCurrency: string | null;
}

/** An amount in billionths. */
export function nanoOf(amount: string): bigint {
  const negative = amount.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? amount.slice(1) : amount).split('.');
  const nano = BigInt(whole) * SCALE + BigInt(fraction.padEnd(PLACES, '0'));
  return negative ? -nano : nano;
}

/** Billionths as an amount, trailing zeros dropped down to two places. */
export function amountOf(nano: bigint): string {
  const abs = nano < 0n ? -nano : nano;
  const fraction = String(abs % SCALE).padStart(PLACES, '0').replace(/0+$/, '').padEnd(2, '0');
  return `${nano < 0n ? '-' : ''}${abs / SCALE}.${fraction}`;
}

export const sumAmounts = (amounts: readonly string[]): string => amountOf(amounts.reduce((sum, a) => sum + nanoOf(a), 0n));

/** The digits of the integer part: thousands grouped in threes by one separator, or not grouped. */
function integerOf(part: string, thousands: string | null): string | null {
  if (part === '') return '0';
  if (/^\d+$/.test(part)) return part;
  const separators = new Set(part.replace(/\d/g, ''));
  if (separators.size !== 1 || (thousands !== null && !separators.has(thousands))) return null;
  const groups = part.split(/[.,]/);
  if (!/^\d{1,3}$/.test(groups[0] ?? '') || !groups.slice(1).every((g) => /^\d{3}$/.test(g))) return null;
  return groups.join('');
}

function lastSeparator(s: string): { at: number; mark: DecimalMark; tail: string } | null {
  const at = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  return at < 0 ? null : { at, mark: s[at] === ',' ? ',' : '.', tail: s.slice(at + 1) };
}

function withoutSymbol(text: string): { rest: string; code: string | null } {
  const found = SYMBOLS.find(([symbol]) => text.includes(symbol));
  return found === undefined ? { rest: text, code: null } : { rest: text.replace(found[0], ''), code: found[1] };
}

/** Billionths of `whole.fraction`, half up past the ninth place. */
function nanoFrom(whole: string, fraction: string): bigint {
  const kept = BigInt(whole) * SCALE + BigInt(fraction.slice(0, PLACES).padEnd(PLACES, '0'));
  return Number(fraction[PLACES] ?? '0') >= 5 ? kept + 1n : kept;
}

/**
 * The decimal mark of a column, from all its values. A value with 1, 2 or 4 to 9 digits after its
 * last `.` or `,` votes for that character, and the most votes win. Null when no value decides.
 */
export function decimalMarkOf(values: readonly string[]): DecimalMark | null {
  const named = { '.': 0, ',': 0 };
  for (const value of values) {
    const last = lastSeparator(withoutSymbol(value).rest.replace(SPACES, ''));
    if (last !== null && /^\d{1,9}$/.test(last.tail) && last.tail.length !== 3) named[last.mark]++;
  }
  if (named['.'] === 0 && named[','] === 0) return null;
  return named[','] > named['.'] ? ',' : '.';
}

/**
 * A cell as an exact decimal. With the `mark` of the column, that character is the decimal point and
 * the other one groups thousands. Without one, a separator before exactly three digits groups thousands.
 */
export function parseAmount(text: string, mark: DecimalMark | null = null): ParsedAmount | null {
  const trimmed = text.trim();
  if (BLANK.has(trimmed)) return { amount: '0.00', symbolCurrency: null };
  const { rest, code: symbolCurrency } = withoutSymbol(trimmed);
  let s = rest.replace(SPACES, '');
  const negative = s.startsWith('-');
  if (negative) s = s.slice(1);
  if (!/^\d[\d.,]*$/.test(s) && !/^[.,]\d+$/.test(s)) return null;

  const last = lastSeparator(s);
  const decimal = last !== null && /^\d+$/.test(last.tail) && (mark === null ? last.tail.length !== 3 : last.mark === mark) ? last : null;
  const thousands = mark === null ? null : mark === '.' ? ',' : '.';
  const whole = integerOf(decimal === null ? s : s.slice(0, decimal.at), thousands);
  if (whole === null || whole.replace(/^0+(?=\d)/, '').length > MAX_WHOLE_DIGITS) return null;
  const nano = nanoFrom(whole, decimal?.tail ?? '');
  return { amount: amountOf(negative ? -nano : nano), symbolCurrency };
}

/**
 * An amount in whole minor units of a currency with `digits` decimals, half away from zero. Null when
 * the figure is not a safe integer, as 18 decimals of a large ETH amount would be.
 */
export function minorOf(amount: string, digits: number): number | null {
  const nano = nanoOf(amount);
  const abs = nano < 0n ? -nano : nano;
  let minor: bigint;
  if (digits >= PLACES) minor = abs * 10n ** BigInt(digits - PLACES);
  else {
    const unit = 10n ** BigInt(PLACES - digits);
    minor = (abs * 2n + unit) / (unit * 2n);
  }
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return nano < 0n ? -Number(minor) : Number(minor);
}
