// The views of the campaigns: a list row with its figures to date and in a range, the totals of the
// list, and the parts of one campaign page. A range counts the leads claimed on its days with what
// they paid and earned to date, against the spend on those days.
import type { Db } from '@launchwrighthq/db';
import type { CampaignRow, PartnerRow } from '../schema.mts';
import { lastLeadOutside, type Lead } from './campaign-attribution.mts';
import { type CampaignFigures, cumulative, figuresOf, type LeadCounts, ltvByAge, networkOf, NO_LEADS, paybackDay, plus, ratio, thinned } from './campaign-figures.mts';
import { type CampaignData, type LinkRef, loadCampaigns, moneyOf, type UserMoney } from './campaign-figures-read.mts';
import { addDays, type CampaignRates, daysBetween, daysFrom, spentToDate, utcDay } from './campaign-spend.mts';
import { customSpan, type Range } from './facts-range.mts';
import type { TagRef } from './tags.mts';

/** Inclusive UTC days. */
export interface DayWindow {
  from: string;
  to: string;
}

export type CampaignStatus = 'running' | 'ended' | 'archived';

/** One stored spend day as the partner typed it: minor units of `currency` as decimal digits. */
export interface SpendDayRef {
  day: string;
  currency: string;
  amountMinor: string;
}

export interface CampaignView {
  id: string;
  name: string;
  status: CampaignStatus;
  startsOn: string;
  endsOn: string | null;
  /** The days run through today. */
  days: number;
  /** `manual`: the partner types the spend. `imported`: the ad tooling of a product feeds it. */
  source: 'manual' | 'imported';
  /** The ad network of an imported campaign, such as `meta`; null for a manual one. */
  network: string | null;
  split: string;
  currency: string;
  /** The stored days of a daily campaign in their typed currency, oldest first; empty for an even one. */
  spendDays: SpendDayRef[];
  /** The typed figure in minor units of `currency`, as decimal digits. */
  amountMinor: string;
  /** The whole spend of an even campaign with an end, in USD; null otherwise. */
  budgetMinor: number | null;
  /** Every stored spend day in USD, later days included. */
  spendMinor: number;
  links: LinkRef[];
  tags: TagRef[];
  /** The last day through today on which a link of a manual campaign had a lead outside its days. */
  lastLeadOutside: string | null;
  createdAt: string;
  figures: CampaignFigures;
  range: CampaignFigures;
  prior: CampaignFigures | null;
}

/** The days of a range through today; null is all time. */
export function dayWindowOf(range: Range, now: Date): DayWindow | null {
  const today = utcDay(now);
  switch (range) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case 'all':
      return null;
    default: {
      const span = customSpan(range);
      const from = utcDay(span.from);
      const last = utcDay(new Date(span.to.getTime() - 1));
      return { from, to: from <= today && last > today ? today : last };
    }
  }
}

/** The window of the same length that ends the day before `w` starts. */
export const priorDays = (w: DayWindow): DayWindow => {
  const length = daysBetween(w.from, w.to) + 1;
  return { from: addDays(w.from, -length), to: addDays(w.from, -1) };
};

const inWindow = (day: string, w: DayWindow | null): boolean => w === null || (day >= w.from && day <= w.to);

/** What the leads did to date. */
export function countsOf(leads: readonly Lead[], money: ReadonlyMap<string, UserMoney>): LeadCounts {
  return leads.reduce((c, l) => {
    const m = money.get(l.userId);
    const net = m?.paid.reduce((n, p) => n + p.minor, 0) ?? 0;
    const earned = m?.earned.reduce((n, e) => n + e.minor, 0) ?? 0;
    return plus(c, { leads: 1, paying: (m?.paid.length ?? 0) > 0 ? 1 : 0, earnedMinor: earned, netMinor: net });
  }, NO_LEADS);
}

export function statusOf(row: CampaignRow, today: string): CampaignStatus {
  if (row.archivedAt !== null) return 'archived';
  return row.endsOn === null || row.endsOn >= today ? 'running' : 'ended';
}

function figuresIn(d: CampaignData, money: ReadonlyMap<string, UserMoney>, w: DayWindow | null, today: string): CampaignFigures {
  return figuresOf(
    countsOf(
      d.leads.filter((l) => inWindow(l.day, w)),
      money,
    ),
    spentToDate(
      d.spend.filter((s) => inWindow(s.day, w)),
      today,
    ),
  );
}

export interface ViewOptions {
  window: DayWindow | null;
  today: string;
  tags: ReadonlyMap<string, TagRef[]>;
  outside: ReadonlyMap<string, string>;
}

export function viewOf(d: CampaignData, money: ReadonlyMap<string, UserMoney>, o: ViewOptions): CampaignView {
  const r = d.row;
  const end = r.endsOn !== null && r.endsOn < o.today ? r.endsOn : o.today;
  const spendMinor = d.spend.reduce((n, s) => n + s.usdMinor, 0);
  return {
    id: r.id,
    name: r.name,
    status: statusOf(r, o.today),
    startsOn: r.startsOn,
    endsOn: r.endsOn,
    days: Math.max(0, daysBetween(r.startsOn, end) + 1),
    source: r.spendSource === 'imported' ? 'imported' : 'manual',
    network: r.network,
    split: r.spendSplit,
    currency: r.currency,
    spendDays: r.spendSplit === 'daily' ? d.spend.map((s) => ({ day: s.day, currency: s.currency, amountMinor: s.amountMinor })) : [],
    amountMinor: r.amountMinor,
    budgetMinor: r.spendSource === 'manual' && r.spendSplit === 'even' && r.endsOn !== null ? spendMinor : null,
    spendMinor,
    links: d.links,
    tags: o.tags.get(r.id) ?? [],
    lastLeadOutside: o.outside.get(r.id) ?? null,
    createdAt: r.createdAt.toISOString(),
    figures: figuresIn(d, money, null, o.today),
    range: figuresIn(d, money, o.window, o.today),
    prior: o.window === null ? null : figuresIn(d, money, priorDays(o.window), o.today),
  };
}

export interface CampaignReadOptions {
  window: DayWindow | null;
  today: string;
  rates: CampaignRates | undefined;
  tagsOf: (ids: string[]) => Promise<ReadonlyMap<string, TagRef[]>>;
}

/** The data, the money of the leads and the views of `rows`, in a fixed number of statements for any count. */
export async function readCampaigns(db: Db, partner: PartnerRow, rows: readonly CampaignRow[], o: CampaignReadOptions): Promise<{ data: CampaignData[]; money: Map<string, UserMoney>; views: CampaignView[] }> {
  const data = await loadCampaigns(db, partner.id, rows, o.today);
  const ids = rows.map((r) => r.id);
  const [money, tags, outside] = await Promise.all([
    moneyOf(
      db,
      partner,
      data.flatMap((d) => d.leads.map((l) => l.userId)),
      o.rates,
    ),
    o.tagsOf(ids),
    lastLeadOutside(db, partner.id, ids, o.today),
  ]);
  return { data, money, views: data.map((d) => viewOf(d, money, { window: o.window, today: o.today, tags, outside })) };
}

/** The figures of a list: the counts and the spend of its rows summed, and the ratios of the sums. */
export function totalsOf(views: readonly CampaignView[], pick: (v: CampaignView) => CampaignFigures | null): CampaignFigures {
  let c = NO_LEADS;
  let spend = 0;
  for (const v of views) {
    const f = pick(v);
    if (f === null) continue;
    c = plus(c, { leads: f.leads, paying: f.paying, earnedMinor: f.returnMinor, netMinor: f.our.netMinor });
    spend += f.spendMinor;
  }
  return figuresOf(c, spend);
}

/** The parts of one campaign page beside its view. */
export function pageOf(d: CampaignData, money: ReadonlyMap<string, UserMoney>, today: string) {
  const earnedOf = (userId: string) => money.get(userId)?.earned ?? [];
  const points = cumulative(
    d.row.startsOn,
    today,
    d.spend,
    d.leads.flatMap((l) => earnedOf(l.userId)),
  );
  const end = d.row.endsOn !== null && d.row.endsOn < today ? d.row.endsOn : today;
  const byDay = new Map<string, Lead[]>();
  for (const l of d.leads) byDay.set(l.day, [...(byDay.get(l.day) ?? []), l]);
  const spendOn = new Map(d.spend.map((s) => [s.day, s.usdMinor]));
  const leadDays = daysFrom(d.row.startsOn, end).map((day) => {
    const c = countsOf(byDay.get(day) ?? [], money);
    const spend = spendOn.get(day) ?? 0;
    return { day, spendMinor: spend, leads: c.leads, paying: c.paying, cplMinor: ratio(spend, c.leads), cacMinor: ratio(spend, c.paying), earnedMinor: c.earnedMinor, ltvMinor: ratio(c.earnedMinor, c.leads), ourNetMinor: c.netMinor };
  });
  const byLink = d.links.map((link) => {
    const c = countsOf(
      d.leads.filter((l) => l.linkId === link.id),
      money,
    );
    return { ...link, leads: c.leads, paying: c.paying, earnedMinor: c.earnedMinor, ltvMinor: ratio(c.earnedMinor, c.leads), ourNetMinor: c.netMinor };
  });
  return {
    cumulative: thinned(points),
    paybackDay: paybackDay(points),
    ltvByAge: ltvByAge(
      d.leads.map((l) => ({ day: l.day, earned: earnedOf(l.userId) })),
      today,
    ),
    leadDays,
    byLink,
    network: networkOf(d.spend, d.leads.length, today),
  };
}
