// The reads behind the campaign figures: the rows, links and spend days of the campaigns, their
// leads, and what each lead paid and earned per UTC day, in USD. The ledger and the payments count
// in the currency of the partner; another currency than USD converts at the rate of each day.
import type { Db } from '@launchwrighthq/db';
import { and, asc, eq, inArray, sql, sum } from 'drizzle-orm';
import { campaignLinks, type CampaignRow, campaignSpendDays, type CampaignSpendDayRow, facts, ledger, links, type PartnerRow } from '../schema.mts';
import { type Lead, leadsOf } from './campaign-attribution.mts';
import { type CampaignRates, convertOn, USD } from './campaign-spend.mts';
import { partnerError } from './errors.mts';
import { EARNING_KINDS } from './ledger-read.mts';

export interface LinkRef {
  id: string;
  code: number;
  name: string;
}

/** What a lead paid and earned, per UTC day, in USD minor units. */
export interface UserMoney {
  paid: Array<{ day: string; minor: number }>;
  earned: Array<{ day: string; minor: number }>;
}

/** One campaign with what its figures read. */
export interface CampaignData {
  row: CampaignRow;
  spend: CampaignSpendDayRow[];
  links: LinkRef[];
  leads: Lead[];
}

const CHUNK = 5000;
const dayOf = (column: typeof facts.createdAt | typeof ledger.earnedAt) => sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD')`;

/** Converts day sums of the partner currency to USD; a day with no rate on it or before it refuses with 422. */
async function toUsd(rates: CampaignRates | undefined, currency: string, rows: Array<{ day: string; minor: number }>): Promise<Array<{ day: string; minor: number }>> {
  if (currency === USD) return rows;
  const done = new Map<string, number>();
  const out: Array<{ day: string; minor: number }> = [];
  for (const r of rows) {
    const key = `${r.day}:${r.minor}`;
    let usd = done.get(key);
    if (usd === undefined) {
      const rated = await convertOn(rates, BigInt(r.minor), currency, r.day);
      if (rated === null) throw partnerError(422, 'partners.campaign.no_rate', `No ${currency} rate on or before ${r.day}.`, { currency, days: [r.day] });
      usd = rated.usdMinor;
      done.set(key, usd);
    }
    out.push({ day: r.day, minor: usd });
  }
  return out;
}

/** What each user paid and earned per day, in USD. */
export async function moneyOf(db: Db, partner: PartnerRow, userIds: readonly string[], rates: CampaignRates | undefined): Promise<Map<string, UserMoney>> {
  const ids = [...new Set(userIds)];
  const paid: Array<{ userId: string; day: string; minor: number }> = [];
  const earned: Array<{ userId: string; day: string; minor: number }> = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const paidDay = dayOf(facts.createdAt);
    const earnedDay = dayOf(ledger.earnedAt);
    const [p, e] = await Promise.all([
      db
        .select({ userId: facts.userId, day: paidDay, n: sql<string>`sum((${facts.payload}->>'amountMinor')::bigint)` })
        .from(facts)
        .where(and(eq(facts.partnerId, partner.id), eq(facts.kind, 'user.paid'), sql`${facts.payload}->>'currency' = ${partner.currency}`, inArray(facts.userId, chunk)))
        .groupBy(facts.userId, paidDay),
      db
        .select({ userId: ledger.userId, day: earnedDay, n: sum(ledger.amountMinor) })
        .from(ledger)
        .where(and(eq(ledger.partnerId, partner.id), inArray(ledger.kind, [...EARNING_KINDS]), eq(ledger.currency, partner.currency), inArray(ledger.userId, chunk)))
        .groupBy(ledger.userId, earnedDay),
    ]);
    for (const r of p) paid.push({ userId: r.userId as string, day: r.day, minor: Number(r.n ?? 0) });
    for (const r of e) earned.push({ userId: r.userId as string, day: r.day, minor: Number(r.n ?? 0) });
  }
  const [paidUsd, earnedUsd] = await Promise.all([toUsd(rates, partner.currency, paid), toUsd(rates, partner.currency, earned)]);
  const out = new Map<string, UserMoney>();
  const of = (userId: string): UserMoney => out.get(userId) ?? (out.set(userId, { paid: [], earned: [] }).get(userId) as UserMoney);
  paid.forEach((r, i) => of(r.userId).paid.push(paidUsd[i] as { day: string; minor: number }));
  earned.forEach((r, i) => of(r.userId).earned.push(earnedUsd[i] as { day: string; minor: number }));
  return out;
}

/** The spend days, links and leads of each campaign, in four statements for any count. */
export async function loadCampaigns(db: Db, partnerId: string, rows: readonly CampaignRow[], today: string): Promise<CampaignData[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [spend, linked, leads] = await Promise.all([
    db.select().from(campaignSpendDays).where(inArray(campaignSpendDays.campaignId, ids)).orderBy(asc(campaignSpendDays.day)),
    db
      .select({ campaignId: campaignLinks.campaignId, id: links.id, code: links.code, name: links.name })
      .from(campaignLinks)
      .innerJoin(links, eq(links.id, campaignLinks.linkId))
      .where(inArray(campaignLinks.campaignId, ids))
      .orderBy(asc(links.code)),
    leadsOf(db, partnerId, ids, today),
  ]);
  return rows.map((row) => ({
    row,
    spend: spend.filter((d) => d.campaignId === row.id),
    links: linked.filter((l) => l.campaignId === row.id).map(({ campaignId: _c, ...l }) => l),
    leads: leads.filter((l) => l.campaignId === row.id),
  }));
}
