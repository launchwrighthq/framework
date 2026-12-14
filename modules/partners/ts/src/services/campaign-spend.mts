// The spend of a campaign: its UTC days, an even spread of one figure, and the conversion of each
// day to USD at the rate of that day. A day without a rate takes the nearest earlier day that has
// one; a day with no earlier rate does not convert. No amount converts at 1:1 unless it is USD.
import { LaunchwrightError, token } from '@launchwrighthq/kernel';
import { partnerError } from './errors.mts';

export const USD = 'USD';
const DAY_MS = 86_400_000;

/** One conversion: USD cents and the stored rate it took, as its source quoted it. */
export interface RatedAmount {
  usdMinor: number;
  rate: { day: string; value: string; quoted: string };
}

/**
 * The dated rates of `payments`: `FxService` of the `FX` token has this shape, so an app binds
 * `CAMPAIGN_RATES` to it. `convert` takes the rate of the day or of the nearest earlier day, and
 * throws `payments.fx.no_rate` when none exists and `payments.fx.currency` for a code outside its
 * list. `backfillGaps` stores the rates of the days in a range that have none, from the sources
 * with history. Without a binding only USD converts.
 */
export interface CampaignRates {
  convert(amountMinor: bigint, currency: string, day: string): Promise<RatedAmount>;
  backfillGaps?(currencies: readonly string[], from: string, to: string): Promise<unknown>;
}

/** The UTC day `YYYY-MM-DD` of a time. */
export const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

const timeOf = (day: string): number => Date.parse(`${day}T00:00:00.000Z`);

export const addDays = (day: string, n: number): string => utcDay(new Date(timeOf(day) + n * DAY_MS));

/** Whole days from `a` to `b`: 0 on one day, negative when `b` is earlier. */
export const daysBetween = (a: string, b: string): number => Math.round((timeOf(b) - timeOf(a)) / DAY_MS);

/** The midnight that starts a UTC day. */
export const dayStart = (day: string): Date => new Date(timeOf(day));

/** Every day from `start` through `end`; empty when `end` is earlier. */
export function daysFrom(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = timeOf(start); t <= timeOf(end); t += DAY_MS) out.push(utcDay(new Date(t)));
  return out;
}

/** Days before the first spend day that a backfill also asks for, so a first day on a weekend or a holiday finds the business day before it. */
export const RATE_LOOKBACK_DAYS = 7;

/** The days of `entries` through `today` that need a rate: the codes other than USD, and the span from the lookback before the first day to the last. */
export function rateSpan(entries: readonly SpendEntry[], today: string): { currencies: string[]; from: string; to: string } | null {
  const past = entries.filter((e) => e.currency !== USD && e.day <= today);
  if (past.length === 0) return null;
  const days = past.map((e) => e.day).sort();
  return { currencies: [...new Set(past.map((e) => e.currency))].sort(), from: addDays(days[0] as string, -RATE_LOOKBACK_DAYS), to: days.at(-1) as string };
}

export const CAMPAIGN_RATES = token<CampaignRates>('partners.campaign-rates');

/** True for a real UTC day in the form `YYYY-MM-DD`. */
export const isDay = (raw: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(timeOf(raw)) && utcDay(dayStart(raw)) === raw;

/** `total` over `days` in whole minor units; the remainder goes to the earliest days, so the days add up to `total`. */
export function evenSpread(total: bigint, days: readonly string[]): Array<{ day: string; amountMinor: bigint }> {
  if (days.length === 0) return [];
  const n = BigInt(days.length);
  const base = total / n;
  const extra = total - base * n;
  return days.map((day, i) => ({ day, amountMinor: base + (BigInt(i) < extra ? 1n : 0n) }));
}

/** One day of spend in minor units of its own currency. A bigint holds 18 decimals of ETH. */
export interface SpendEntry {
  day: string;
  currency: string;
  amountMinor: bigint;
  impressions?: number | null;
  clicks?: number | null;
}

/** One day of spend with its USD amount and the rate it took; `usdMinor` is null when no rate exists. */
export interface RatedDay extends SpendEntry {
  usdMinor: number | null;
  rate: string | null;
  rateQuoted: string | null;
  rateDay: string | null;
}

const codeOf = (err: unknown): string | undefined => (err instanceof LaunchwrightError ? err.code : undefined);

/**
 * `amountMinor` of `currency` in USD at the rate of `day`, or null when no rate exists on or before
 * it. A code that the rates refuse gives 400 `partners.campaign.currency`.
 */
export async function convertOn(rates: CampaignRates | undefined, amountMinor: bigint, currency: string, day: string): Promise<RatedAmount | null> {
  if (currency === USD) {
    if (amountMinor > BigInt(Number.MAX_SAFE_INTEGER) || amountMinor < BigInt(Number.MIN_SAFE_INTEGER)) throw partnerError(400, 'partners.campaign.spend', 'The USD amount is too large.');
    return { usdMinor: Number(amountMinor), rate: { day, value: '1', quoted: 'usd_per_unit' } };
  }
  if (rates === undefined) return null;
  try {
    return await rates.convert(amountMinor, currency, day);
  } catch (err) {
    if (codeOf(err) === 'payments.fx.no_rate') return null;
    if (codeOf(err) === 'payments.fx.currency') throw partnerError(400, 'partners.campaign.currency', `Currency ${currency} has no exchange rate.`, { currency }, err);
    throw err;
  }
}

/** Each entry in USD. A future day takes the newest rate on or before `today`; a day with no rate keeps `usdMinor` null. */
export async function rateDays(rates: CampaignRates | undefined, entries: readonly SpendEntry[], today: string): Promise<RatedDay[]> {
  const out: RatedDay[] = [];
  for (const e of entries) {
    const rated = await convertOn(rates, e.amountMinor, e.currency, e.day > today ? today : e.day);
    out.push({ ...e, usdMinor: rated?.usdMinor ?? null, rate: rated?.rate.value ?? null, rateQuoted: rated?.rate.quoted ?? null, rateDay: rated?.rate.day ?? null });
  }
  return out;
}

/** The spend on the days through `today`. */
export const spentToDate = (days: ReadonlyArray<{ day: string; usdMinor: number }>, today: string): number => days.reduce((n, d) => (d.day <= today ? n + d.usdMinor : n), 0);
