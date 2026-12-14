// The figures of a campaign from its leads, their money and its spend. Pure: every input is read.
// Money is USD minor units; a ratio in basis points. A ratio with a zero divisor is null.
import { addDays, daysFrom } from './campaign-spend.mts';

/** What a set of leads did: how many, how many paid, what the partner earned and the net revenue they paid. */
export interface LeadCounts {
  leads: number;
  paying: number;
  earnedMinor: number;
  netMinor: number;
}

export const NO_LEADS: LeadCounts = { leads: 0, paying: 0, earnedMinor: 0, netMinor: 0 };

/** The figures of the partner, and `our` for the operator: the net revenue of the leads and its return on the spend. */
export interface CampaignFigures {
  spendMinor: number;
  leads: number;
  paying: number;
  cplMinor: number | null;
  cacMinor: number | null;
  /** What the leads earned the partner. */
  returnMinor: number;
  /** Return per lead. */
  ltvMinor: number | null;
  profitMinor: number;
  roiBp: number | null;
  /** Return over spend. */
  roasBp: number | null;
  our: { netMinor: number; netPerLeadMinor: number | null; roasBp: number | null };
}

export const ratio = (top: number, divisor: number, scale = 1): number | null => (divisor === 0 ? null : Math.round((top * scale) / divisor));

export const plus = (a: LeadCounts, b: Partial<LeadCounts>): LeadCounts => ({
  leads: a.leads + (b.leads ?? 0),
  paying: a.paying + (b.paying ?? 0),
  earnedMinor: a.earnedMinor + (b.earnedMinor ?? 0),
  netMinor: a.netMinor + (b.netMinor ?? 0),
});

/** The figures of `c` against `spendMinor`, the spend to date of the same days. */
export function figuresOf(c: LeadCounts, spendMinor: number): CampaignFigures {
  const profit = c.earnedMinor - spendMinor;
  return {
    spendMinor,
    leads: c.leads,
    paying: c.paying,
    cplMinor: ratio(spendMinor, c.leads),
    cacMinor: ratio(spendMinor, c.paying),
    returnMinor: c.earnedMinor,
    ltvMinor: ratio(c.earnedMinor, c.leads),
    profitMinor: profit,
    roiBp: ratio(profit, spendMinor, 10_000),
    roasBp: ratio(c.earnedMinor, spendMinor, 10_000),
    our: { netMinor: c.netMinor, netPerLeadMinor: ratio(c.netMinor, c.leads), roasBp: ratio(c.netMinor, spendMinor, 10_000) },
  };
}

export interface CumulativePoint {
  day: string;
  spendMinor: number;
  earnedMinor: number;
}

/** Spend and earned as running sums, one point per day from the start through today. Earned dated before the start counts on the first day. */
export function cumulative(startsOn: string, today: string, spend: ReadonlyArray<{ day: string; usdMinor: number }>, earned: ReadonlyArray<{ day: string; minor: number }>): CumulativePoint[] {
  const spendOn = new Map<string, number>();
  for (const d of spend) spendOn.set(d.day, (spendOn.get(d.day) ?? 0) + d.usdMinor);
  const earnedOn = new Map<string, number>();
  for (const e of earned) {
    const day = e.day < startsOn ? startsOn : e.day;
    earnedOn.set(day, (earnedOn.get(day) ?? 0) + e.minor);
  }
  let s = 0;
  let g = 0;
  return daysFrom(startsOn, today).map((day) => {
    s += spendOn.get(day) ?? 0;
    g += earnedOn.get(day) ?? 0;
    return { day, spendMinor: s, earnedMinor: g };
  });
}

/** The first day from which earned stays at or above spend through the last point; null below the line today, or with nothing spent. */
export function paybackDay(points: readonly CumulativePoint[]): string | null {
  const last = points.at(-1);
  if (last === undefined || last.spendMinor === 0) return null;
  let found: string | null = null;
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i] as CumulativePoint;
    if (p.earnedMinor < p.spendMinor) break;
    found = p.day;
  }
  return found;
}

/** Daily points for the first 92 days; then every seventh day and the last one. */
export const thinned = <T,>(points: readonly T[]): T[] => points.filter((_, i) => i < 92 || (i - 92) % 7 === 6 || i === points.length - 1);

/** The lead ages that LTV is read at, in days. A page shows the ages that a lead reached. */
export const LTV_AGES = [1, 3, 7, 14, 21, 30, 60, 90, 180, 365] as const;

/** One lead with the earnings of each of its line days. */
export interface LeadMoney {
  day: string;
  earned: ReadonlyArray<{ day: string; minor: number }>;
}

/** Per age: the leads at least that old and what they earned within that many days of their claim, per lead. */
export function ltvByAge(leads: readonly LeadMoney[], today: string): Array<{ age: number; leads: number; ltvMinor: number | null }> {
  const oldest = leads.reduce<string | null>((a, l) => (a === null || l.day < a ? l.day : a), null);
  if (oldest === null) return [];
  return LTV_AGES.filter((age) => addDays(oldest, age) <= today).map((age) => {
    const old = leads.filter((l) => addDays(l.day, age) <= today);
    const earned = old.reduce((n, l) => n + l.earned.filter((e) => e.day <= addDays(l.day, age)).reduce((m, e) => m + e.minor, 0), 0);
    return { age, leads: old.length, ltvMinor: ratio(earned, old.length) };
  });
}

/** The network figures of the spend days that carry counts; null when none does. */
export function networkOf(days: ReadonlyArray<{ day: string; usdMinor: number; impressions: number | null; clicks: number | null }>, leads: number, today: string) {
  const counted = days.filter((d) => d.day <= today && (d.impressions !== null || d.clicks !== null));
  if (counted.length === 0) return null;
  const impressions = counted.reduce((n, d) => n + (d.impressions ?? 0), 0);
  const clicks = counted.reduce((n, d) => n + (d.clicks ?? 0), 0);
  const spend = counted.reduce((n, d) => n + d.usdMinor, 0);
  return { impressions, clicks, ctrBp: ratio(clicks, impressions, 10_000), cpcMinor: ratio(spend, clicks), cpmMinor: ratio(spend, impressions, 1000), clickToLeadBp: ratio(leads, clicks, 10_000) };
}
