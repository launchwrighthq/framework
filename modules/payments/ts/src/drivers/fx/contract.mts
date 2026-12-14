// The `fx` driver kind: a source of exchange rates against USD. `FxService` asks the sources in
// config order, stores one rate per currency and day, and converts at a dated rate.
import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';

/** The version of the `fx` driver kind's interface. A breaking change bumps it. */
export const FX_SPEC_VERSION = '1';

/** `history`: the driver gives past days. Without it, `history()` rejects with `payments.fx.unsupported`. */
export const FX_CAPABILITIES = ['history'] as const;

/**
 * How a source quotes a rate. `per_usd`: units of the currency for one USD (a fiat source, EUR
 * 0.92). `usd_per_unit`: USD for one unit of the currency (a crypto source, BTC 46804.47).
 */
export type FxQuoted = 'per_usd' | 'usd_per_unit';

/** One rate of one currency on one day, as the source gave it. */
export interface FxQuote {
  currency: string;
  /** The UTC day the rate is for, `YYYY-MM-DD`. A source that names its publication day gives that day. */
  day: string;
  /** A positive decimal, every digit the source sent, for example `0.92421` or `46804.472830154664`. */
  value: string;
  quoted: FxQuoted;
}

export interface FxSource extends Driver {
  /** The codes of `FX_CURRENCIES` that this source prices. Never USD. */
  readonly currencies: ReadonlySet<string>;
  /**
   * The newest rate of each code of `currencies` that the source prices. A code the source does
   * not price, or has no rate for, is left out. Rejects with `payments.fx.fetch` when the call fails.
   */
  latest(currencies: readonly string[]): Promise<FxQuote[]>;
  /**
   * The rates of each code on each day from `from` to `to`, both included. A day without a rate
   * at the source is left out. Rejects with `payments.fx.fetch` when the call fails, and with
   * `payments.fx.unsupported` without the `history` capability.
   */
  history(currencies: readonly string[], from: string, to: string): Promise<FxQuote[]>;
}

/** A UTC day, `YYYY-MM-DD`. */
export const FX_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A non-negative decimal as text: digits, an optional fraction, an optional exponent. */
export const FX_DECIMAL = /^\d+(\.\d+)?(e[-+]?\d+)?$/i;

/** True when `value` is a decimal above zero. */
export function positiveDecimal(value: string): boolean {
  return FX_DECIMAL.test(value) && Number(value) > 0;
}

/** The UTC day of `date`, `YYYY-MM-DD`. */
export function fxDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The error of a failed rate call. The message names the driver and the call, never a key. */
export function fetchError(driver: string, operation: string, cause?: unknown, reason?: string): LaunchwrightError {
  return new LaunchwrightError('payments.fx.fetch', `fx ${driver} ${operation}: ${reason ?? 'the call failed'}.`, { cause, context: { driver, operation } });
}

/** The error of `history()` on a driver without the `history` capability. */
export function noHistory(driver: string): LaunchwrightError {
  return new LaunchwrightError('payments.fx.unsupported', `fx driver "${driver}" gives no past days.`, { context: { driver } });
}

/** The quotes of one day of a `{ CODE: units per USD }` map, for the asked codes only. */
export function perUsdQuotes(day: string, rates: unknown, asked: readonly string[]): FxQuote[] {
  if (typeof rates !== 'object' || rates === null) return [];
  const map = rates as Record<string, unknown>;
  return asked.flatMap((currency) => {
    const raw = map[currency];
    const value = typeof raw === 'number' ? String(raw) : '';
    return positiveDecimal(value) ? [{ currency, day, value, quoted: 'per_usd' as const }] : [];
  });
}
