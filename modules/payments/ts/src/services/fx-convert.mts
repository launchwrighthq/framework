// Exact conversion of minor units at dated rates against USD. Every step is a bigint, and the
// result rounds once, half away from zero.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { FX_DECIMAL, type FxQuoted } from '../drivers/fx/contract.mts';

/** The minor digits of USD. */
const USD_DIGITS = 2;

interface Decimal {
  units: bigint;
  /** The value is `units / 10^scale`. */
  scale: bigint;
}

/** `text` (a match of `FX_DECIMAL`) as units over a power of ten, every digit kept. */
function decimalOf(text: string): Decimal {
  if (!FX_DECIMAL.test(text)) throw new LaunchwrightError('payments.fx.rate', `Rate "${text}" is not a decimal.`, { context: { value: text } });
  const [mantissa = '0', exponent = '0'] = text.toLowerCase().split('e');
  const [whole = '0', fraction = ''] = mantissa.split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return scale >= 0 ? { units: digits, scale: BigInt(scale) } : { units: digits * 10n ** BigInt(-scale), scale: 0n };
}

/** `decimalOf` of a rate. Throws `payments.fx.rate` for zero. */
function positiveRate(value: string): Decimal {
  const rate = decimalOf(value);
  if (rate.units === 0n) throw new LaunchwrightError('payments.fx.rate', `Rate "${value}" is zero.`, { context: { value } });
  return rate;
}

/** `num / den` rounded half away from zero. `den` is above zero. */
function divRound(num: bigint, den: bigint): bigint {
  const sign = num < 0n ? -1n : 1n;
  const abs = num * sign;
  return sign * ((2n * abs + den) / (2n * den));
}

/**
 * `amountMinor` minor units of a currency with `digits` decimals, as USD cents at `value` quoted
 * `quoted`. Throws `payments.fx.rate` for a rate that is not a decimal above zero.
 */
export function usdMinorAt(amountMinor: bigint, digits: number, value: string, quoted: FxQuoted): bigint {
  const rate = positiveRate(value);
  const usd = 10n ** BigInt(USD_DIGITS);
  const minor = 10n ** BigInt(digits);
  if (quoted === 'usd_per_unit') return divRound(amountMinor * rate.units * usd, minor * 10n ** rate.scale);
  return divRound(amountMinor * usd * 10n ** rate.scale, minor * rate.units);
}

/** One currency of a conversion: its minor digits and its rate against USD. */
export interface RatedCurrency {
  digits: number;
  value: string;
  quoted: FxQuoted;
}

/** The fraction digits of the text of a cross rate. */
const CROSS_DIGITS = 18;

/** USD for one unit, as `num / den`. */
function usdFraction(side: RatedCurrency): { num: bigint; den: bigint } {
  const rate = positiveRate(side.value);
  const scale = 10n ** rate.scale;
  return side.quoted === 'usd_per_unit' ? { num: rate.units, den: scale } : { num: scale, den: rate.units };
}

/** `amountMinor` minor units of `from` as minor units of `to`, rounded once. */
export function crossMinorAt(amountMinor: bigint, from: RatedCurrency, to: RatedCurrency): bigint {
  const a = usdFraction(from);
  const b = usdFraction(to);
  return divRound(amountMinor * a.num * b.den * 10n ** BigInt(to.digits), a.den * b.num * 10n ** BigInt(from.digits));
}

/** Units of `to` for one unit of `from`, as a decimal of at most 18 fraction digits. */
export function crossRate(from: RatedCurrency, to: RatedCurrency): string {
  const a = usdFraction(from);
  const b = usdFraction(to);
  const digits = divRound(a.num * b.den * 10n ** BigInt(CROSS_DIGITS), a.den * b.num).toString().padStart(CROSS_DIGITS + 1, '0');
  const fraction = digits.slice(-CROSS_DIGITS).replace(/0+$/, '');
  return `${digits.slice(0, -CROSS_DIGITS)}${fraction === '' ? '' : `.${fraction}`}`;
}

/** USD for one unit of the currency, as a number for display. */
export function usdPerUnit(value: string, quoted: FxQuoted): number {
  return quoted === 'usd_per_unit' ? Number(value) : 1 / Number(value);
}
