// The currencies that the `fx` driver kind prices against USD: 50 fiat currencies and five crypto
// coins. The fiat order is the order a currency picker shows.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { currencyDecimals } from './money.mts';

export type FxCurrencyKind = 'fiat' | 'crypto';

export interface FxCurrency {
  /** The upper case code, for example `EUR` or `TON`. */
  code: string;
  kind: FxCurrencyKind;
  /** The decimals of one minor unit: 2 for EUR cents, 0 for JPY, 9 for TON nanotons. */
  digits: number;
}

/** USD, the base of every rate. */
export const FX_BASE = 'USD';

/** The fiat codes, ISO 4217. */
export const FX_FIAT_CODES: readonly string[] = (
  'USD EUR GBP RUB UAH KZT BYN INR TRY BRL MXN ARS CLP COP PEN IDR PHP THB VND MYR SGD JPY CNY HKD ' +
  'TWD KRW AUD NZD CAD CHF SEK NOK DKK PLN CZK HUF RON BGN ILS AED SAR EGP NGN ZAR KES PKR BDT GEL AZN UZS'
).split(' ');

/** The base unit of each coin on its chain: satoshi, wei, nanoton, lamport, litoshi. */
const CRYPTO_DIGITS: ReadonlyArray<readonly [string, number]> = [
  ['BTC', 8],
  ['ETH', 18],
  ['TON', 9],
  ['SOL', 9],
  ['LTC', 8],
];

export const FX_CRYPTO_CODES: readonly string[] = CRYPTO_DIGITS.map(([code]) => code);

/** Every currency of the fx list, fiat first. */
export const FX_CURRENCIES: readonly FxCurrency[] = [
  ...FX_FIAT_CODES.map((code): FxCurrency => ({ code, kind: 'fiat', digits: currencyDecimals(code) })),
  ...CRYPTO_DIGITS.map(([code, digits]): FxCurrency => ({ code, kind: 'crypto', digits })),
];

const BY_CODE = new Map(FX_CURRENCIES.map((c) => [c.code, c]));

/** The fx currency of `code`, or undefined for a code outside the list. */
export function findFxCurrency(code: string): FxCurrency | undefined {
  return BY_CODE.get(code.toUpperCase());
}

/** The fx currency of `code`. Throws `payments.fx.currency` for a code outside the list. */
export function fxCurrency(code: string): FxCurrency {
  const found = findFxCurrency(code);
  if (!found) {
    throw new LaunchwrightError('payments.fx.currency', `Currency "${code}" is not in the fx list (FX_CURRENCIES).`, { context: { currency: code } });
  }
  return found;
}
