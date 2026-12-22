// Amounts in minor units as text and back, by the decimals of the currency. Pure `Intl`, so the
// console page reads it too.

const FALLBACK_DECIMALS = 2;

/** The decimals of a currency: 2 for USD, 0 for JPY. */
export function decimalsOf(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? FALLBACK_DECIMALS;
}

/** `4000` in USD gives `$40.00`. */
export function moneyText(minor: number, currency: string, locale = 'en'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(minor / 10 ** decimalsOf(currency));
}

/** `4000` in USD gives `40.00`, for a text field. */
export function amountText(minor: number, currency: string): string {
  const decimals = decimalsOf(currency);
  return (minor / 10 ** decimals).toFixed(decimals);
}

/** `40` or `40.5` in USD gives minor units. Undefined for a text that is no amount from 0 up. */
export function minorOf(text: string, currency: string): number | undefined {
  const plain = text.trim();
  const decimals = decimalsOf(currency);
  if (!/^\d+(\.\d+)?$/.test(plain) || (plain.split('.')[1]?.length ?? 0) > decimals) return undefined;
  return Math.round(Number(plain) * 10 ** decimals);
}
