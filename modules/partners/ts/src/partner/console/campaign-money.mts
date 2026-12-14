// The money and the days of the campaign pages: the currencies of the fx list with the decimals of
// their minor unit, typed sums as minor units in decimal digits (18 decimals of ETH pass 2^53),
// USD figures, ratios in basis points and UTC days.
import { CRYPTO_CODES, FIAT_CODES } from './spend-import/currencies.mts';

/** The base unit of each coin on its chain: satoshi, wei, nanoton, lamport, litoshi. */
const CRYPTO_DIGITS: Readonly<Record<string, number>> = { BTC: 8, ETH: 18, TON: 9, SOL: 9, LTC: 8 };

const CRYPTO_NAMES: Readonly<Record<string, string>> = { BTC: 'Bitcoin', ETH: 'Ether', TON: 'Toncoin', SOL: 'Solana', LTC: 'Litecoin' };

export const isCrypto = (code: string): boolean => code in CRYPTO_DIGITS;

/** The decimals of the minor unit: ISO 4217 for fiat (2 for EUR, 0 for JPY), the chain unit for a coin. */
export function currencyDigits(code: string): number {
  const coin = CRYPTO_DIGITS[code];
  if (coin !== undefined) return coin;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
}

const fiatName = (code: string): string => new Intl.DisplayNames(['en'], { type: 'currency' }).of(code) ?? code;

/** The options of a currency picker: fiat first, then the coins, as `EUR, Euro`. */
export const CURRENCY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  ...FIAT_CODES.map((code) => ({ value: code, label: `${code}, ${fiatName(code)}` })),
  ...CRYPTO_CODES.map((code) => ({ value: code, label: `${code}, ${CRYPTO_NAMES[code] ?? code}` })),
];

/**
 * A sum that a person typed, as minor units in decimal digits, or null for a text that is no sum or
 * that has more decimals than the currency. `1,500.00` and `1500,5` both read.
 */
export function typedMinor(text: string, currency: string): string | null {
  const raw = text.replace(/\s/g, '');
  const plain = raw.includes(',') && raw.includes('.') ? raw.replace(/,/g, '') : raw.replace(',', '.');
  const match = /^(\d+)(?:\.(\d+))?$/.exec(plain);
  if (match === null) return null;
  const digits = currencyDigits(currency);
  const fraction = match[2] ?? '';
  if (fraction.length > digits) return null;
  const minor = `${match[1] ?? ''}${fraction.padEnd(digits, '0')}`.replace(/^0+/, '');
  return minor === '' ? '0' : minor;
}

/** Minor units in decimal digits as a plain decimal, `1500.00` or `8.400000000`. */
export function minorDecimal(minor: string, currency: string): string {
  const digits = currencyDigits(currency);
  if (digits === 0) return minor;
  const padded = minor.padStart(digits + 1, '0');
  return `${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

/** A decimal without the zeros at its end, `8.4` for `8.400000000`. */
const trimZeros = (decimal: string): string => (decimal.includes('.') ? decimal.replace(/0+$/, '').replace(/\.$/, '') : decimal);

/** Minor units in their currency for a reader: `€1,500.00`, or `118.55 TON` for a coin. */
export function typedMoney(minor: string, currency: string): string {
  const decimal = minorDecimal(minor, currency);
  if (isCrypto(currency)) return `${trimZeros(decimal)} ${currency}`;
  const digits = currencyDigits(currency);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(decimal));
}

/** USD cents as `$1,860.00`; null as `-`. */
export function usd(minor: number | null): string {
  if (minor === null) return '-';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(minor / 100);
}

/** USD cents with a sign: `+$244.60`, `-$317.49`. */
export const signedUsd = (minor: number | null): string => (minor === null ? '-' : minor > 0 ? `+${usd(minor)}` : usd(minor));

/** Basis points as a percent, `113.2%`. */
export const percentBp = (bp: number | null): string => (bp === null ? '-' : `${(bp / 100).toFixed(1)}%`);

/** Basis points as a percent with a sign, `+13.2%`. */
export const signedPercentBp = (bp: number | null): string => (bp !== null && bp > 0 ? `+${percentBp(bp)}` : percentBp(bp));

/** USD for one unit of a stored rate: a rate quoted per USD is turned over. */
export const usdPerUnit = (value: string, quoted: string | null): number => (quoted === 'usd_per_unit' ? Number(value) : 1 / Number(value));

/** `1 EUR = 1.0512 USD`. */
export const rateText = (currency: string, perUnit: number): string => `1 ${currency} = ${perUnit.toLocaleString('en-US', { maximumSignificantDigits: 6 })} USD`;

/** The UTC day of a time in milliseconds, `YYYY-MM-DD`. */
export const todayUtc = (nowMs: number): string => new Date(nowMs).toISOString().slice(0, 10);

const DAY_MS = 86_400_000;
const timeOf = (day: string): number => Date.parse(`${day}T00:00:00.000Z`);

/** Every day from `start` through `end`; empty when `end` is earlier. */
export function daysFrom(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = timeOf(start); t <= timeOf(end); t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** `Nov 20`, in UTC like the days of the server. */
export const campaignDay = (day: string): string => new Date(timeOf(day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** `Nov 20 to now`, `Nov 3 to Nov 9`. */
export const dayRange = (startsOn: string, endsOn: string | null): string => `${campaignDay(startsOn)} to ${endsOn === null ? 'now' : campaignDay(endsOn)}`;
