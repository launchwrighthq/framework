import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * An amount of money in integer minor units: 1234 USD is 12.34 USD.
 * `currency` is an ISO 4217 code in upper case.
 */
export interface Money {
  minor: number;
  currency: string;
}

/** Currencies whose minor unit is not 1/100. Every other currency has two decimals. */
const EXPONENTS: Readonly<Record<string, number>> = { JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, BHD: 3, KWD: 3, OMR: 3, TND: 3 };

/** The number of decimals of a currency's minor unit. */
export function exponentOf(currency: string): number {
  return EXPONENTS[currency] ?? 2;
}

function checkCurrency(currency: string): void {
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new LaunchwrightError('ops.money.currency', `"${currency}" is not an ISO 4217 currency code`, { context: { currency } });
  }
}

/**
 * Money from an amount in major units, as a supplier API sends it (a number or a decimal string).
 * It rounds to the nearest minor unit. A value that is not a finite number throws `ops.money.amount`.
 */
export function money(major: number | string, currency: string): Money {
  checkCurrency(currency);
  const value = typeof major === 'string' ? Number(major.trim()) : major;
  if ((typeof major === 'string' && major.trim() === '') || !Number.isFinite(value)) {
    throw new LaunchwrightError('ops.money.amount', `"${String(major)}" is not an amount of ${currency}`, {
      context: { currency },
    });
  }
  const minor = Math.round(value * 10 ** exponentOf(currency));
  return { minor: Object.is(minor, -0) ? 0 : minor, currency };
}

/** Money from integer minor units. */
export function fromMinor(minor: number, currency: string): Money {
  checkCurrency(currency);
  if (!Number.isSafeInteger(minor)) {
    throw new LaunchwrightError('ops.money.amount', `${minor} is not an integer number of minor units`, { context: { currency } });
  }
  return { minor: minor === 0 ? 0 : minor, currency };
}

/** The amount in major units, for a comparison with a floor. */
export function toMajor(m: Money): number {
  return m.minor / 10 ** exponentOf(m.currency);
}

/** `12.34 USD`. The sign comes first: `-0.50 EUR`. */
export function formatMoney(m: Money): string {
  const exp = exponentOf(m.currency);
  const abs = Math.abs(m.minor);
  const units = Math.floor(abs / 10 ** exp);
  const rest = exp === 0 ? '' : `.${String(abs % 10 ** exp).padStart(exp, '0')}`;
  return `${m.minor < 0 ? '-' : ''}${units}${rest} ${m.currency}`;
}

/** The sum of each currency, sorted by currency code. It never converts between currencies. */
export function sumByCurrency(amounts: Iterable<Money>): Money[] {
  const totals = new Map<string, number>();
  for (const m of amounts) totals.set(m.currency, (totals.get(m.currency) ?? 0) + m.minor);
  return [...totals.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, minor]) => ({ minor, currency }));
}
