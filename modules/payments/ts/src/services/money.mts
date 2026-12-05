// Money in integer minor units. A `bigint` holds the amount, so no float rounds it.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** An amount in integer minor units: USD cents, whole Stars (XTR), or token base units. */
export interface Money {
  /** An upper case code, for example `USD` or `XTR`. */
  readonly currency: string;
  readonly minor: bigint;
}

/** The JSON form of `Money`: the amount as a decimal string, because JSON has no bigint. */
export interface MoneyJson {
  currency: string;
  minor: string;
}

/** ISO 4217 currencies whose minor unit is the major unit, plus Telegram Stars (`XTR`). */
const ZERO_DECIMAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF', 'XTR']);
/** ISO 4217 currencies with three decimals. */
const THREE_DECIMAL = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

const CURRENCY = /^[A-Z]{3}$/;

/** The number of decimals of a currency's minor unit: 0, 2 or 3. */
export function currencyDecimals(currency: string): number {
  const c = currency.toUpperCase();
  if (ZERO_DECIMAL.has(c)) return 0;
  if (THREE_DECIMAL.has(c)) return 3;
  return 2;
}

/**
 * Makes `Money` from a currency code and an integer amount. Throws `payments.money.invalid` for
 * a code that is not three letters, or for an amount that is not an integer.
 */
export function money(currency: string, minor: bigint | number): Money {
  const code = currency.toUpperCase();
  if (!CURRENCY.test(code)) {
    throw new LaunchwrightError('payments.money.invalid', `Currency "${currency}" is not a three-letter code.`, { context: { currency } });
  }
  if (typeof minor === 'number' && !Number.isSafeInteger(minor)) {
    throw new LaunchwrightError('payments.money.invalid', `Amount ${minor} is not a safe integer of minor units.`, { context: { currency: code } });
  }
  return { currency: code, minor: BigInt(minor) };
}

/** `"9.99"` or `9.99` in major units, with `decimals` decimals, as minor units (`999n`). */
export function toMinor(value: string | number, decimals: number): bigint {
  const text = typeof value === 'number' ? value.toFixed(decimals) : value.trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) throw new LaunchwrightError('payments.money.invalid', `"${String(value)}" is not a decimal amount.`, { context: { value: String(value) } });
  const fraction = m[3] ?? '';
  if (fraction.length > decimals && /[^0]/.test(fraction.slice(decimals))) {
    throw new LaunchwrightError('payments.money.invalid', `Amount ${text} has more than ${decimals} decimals.`, { context: { value: text, decimals } });
  }
  const minor = BigInt(m[2] ?? '0') * 10n ** BigInt(decimals) + BigInt(fraction.slice(0, decimals).padEnd(decimals, '0') || '0');
  return m[1] ? -minor : minor;
}

/** Minor units as a major-unit decimal string: `999n` with 2 decimals is `"9.99"`. */
export function toMajor(minor: bigint, decimals: number): string {
  const negative = minor < 0n;
  const digits = (negative ? -minor : minor).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = decimals > 0 ? `.${digits.slice(digits.length - decimals)}` : '';
  return `${negative ? '-' : ''}${whole}${fraction}`;
}

/** The JSON form of an amount, for outbox payloads and API answers. */
export function moneyJson(m: Money): MoneyJson {
  return { currency: m.currency, minor: m.minor.toString() };
}

/** True when both amounts have the same currency and the same value. */
export function sameMoney(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.minor === b.minor;
}
