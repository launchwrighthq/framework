// The arithmetic of a share line: what a payment counts from, its conversion to the currency of the
// partner, the share of it, and the part that a refund takes back.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { BaseKind } from '../schema.mts';

/** An amount in another currency, with the rate that gave it. */
export interface RatedMinor {
  minor: number;
  /** Units of the target currency for one unit of the source currency, a decimal. */
  rate: string;
  /** The UTC day of the stored rate. */
  day: string;
  source: string;
}

/** The dated rates of `payments`: `FxService` of the `FX` token has this shape. */
export interface LedgerRates {
  exchange(amountMinor: bigint, from: string, to: string, day: string, opts?: { tx?: Db }): Promise<RatedMinor>;
}

/** What a share counts from, in minor units of the payment currency. */
export interface ShareBase {
  minor: bigint;
  currency: string;
  kind: BaseKind;
}

/** A base in the currency of the ledger. The rate fields are null when the payment has that currency. */
export interface RatedBase {
  minor: bigint;
  rate: string | null;
  rateDay: string | null;
  rateSource: string | null;
}

/** What went back of a payment: the sum of its refunds and its price in one currency, or all of it. */
export type TakenBack = { refundedMinor: bigint; priceMinor: bigint } | 'whole';

/** The errors of a rate that does not exist yet: no stored rate, or a currency that the project gave no rate. */
const NO_RATE = new Set(['payments.fx.no_rate', 'payments.fx.currency']);

/** The base of a payment: the price without the fee, or the price when nobody named a fee. */
export function baseOf(p: { priceMinor: bigint; feeMinor: bigint | null; currency: string }): ShareBase {
  return p.feeMinor === null ? { minor: p.priceMinor, currency: p.currency, kind: 'price' } : { minor: p.priceMinor - p.feeMinor, currency: p.currency, kind: 'net' };
}

/** The base in currency `to` at the rate of the UTC day of `at`. Null when no rate exists. Any other failure of the rates goes up. */
export async function ratedBase(rates: LedgerRates | undefined, base: ShareBase, to: string, at: Date, tx: Db): Promise<RatedBase | null> {
  if (base.currency === to) return { minor: base.minor, rate: null, rateDay: null, rateSource: null };
  if (rates === undefined) return null;
  try {
    const out = await rates.exchange(base.minor, base.currency, to, at.toISOString().slice(0, 10), { tx });
    return { minor: BigInt(out.minor), rate: out.rate, rateDay: out.day, rateSource: out.source };
  } catch (cause) {
    if (cause instanceof LaunchwrightError && NO_RATE.has(cause.code)) return null;
    throw cause;
  }
}

/** The share of a base in basis points, rounded down. Throws `partners.ledger.amount` past the safe integers. */
export function shareOf(baseMinor: bigint | number, bp: number): number {
  const share = (BigInt(baseMinor) * BigInt(bp)) / 10_000n;
  if (share > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new LaunchwrightError('partners.ledger.amount', `A share of ${share} minor units is above the safe integer range.`, { context: { baseMinor: String(baseMinor), bp } });
  }
  return Number(share);
}

/** The part of `amount` that `back` takes, rounded down, and all of it when the whole price went back. */
export function partOf(amount: bigint, back: TakenBack): bigint {
  if (back === 'whole' || back.refundedMinor >= back.priceMinor) return amount;
  return (amount * back.refundedMinor) / back.priceMinor;
}
