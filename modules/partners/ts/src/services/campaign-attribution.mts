// Who the leads of a campaign are. A manual campaign owns a claim through one of its links on a
// UTC day it covers. An imported campaign owns a claim that reaches one of its ads on such a day:
// by the click id first, else by the link of the ad, so two campaigns never count one arrival.
import type { Db } from '@launchwrighthq/db';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, eq, inArray, isNotNull, lte, ne, or, type SQL, sql } from 'drizzle-orm';
import { campaignAds, campaignLinks, campaigns, links } from '../schema.mts';

/** One lead of a campaign: the user, the link of the claim and the UTC day of the claim. */
export interface Lead {
  campaignId: string;
  userId: string;
  linkId: string | null;
  day: string;
}

const claimDay: SQL<string> = sql<string>`to_char(${claims.claimedAt} at time zone 'UTC', 'YYYY-MM-DD')`;

/** The claim falls on a day of the campaign: from its start through its end, or through `today` while it runs open. */
const inCampaignDays = (today: string): SQL => sql`${claimDay} >= ${campaigns.startsOn} and ${claimDay} <= coalesce(${campaigns.endsOn}, ${today})`;

/** A claim that counts: through a link of the partner, and not rejected. */
const counts = (partnerId: string): SQL =>
  and(ne(claims.state, 'rejected'), sql`${claims.partnerLinkId} in (select ${links.id} from ${links} where ${links.partnerId} = ${partnerId})`) as SQL;

async function manualLeads(db: Db, partnerId: string, ids: readonly string[], today: string): Promise<Lead[]> {
  return db
    .select({ campaignId: campaignLinks.campaignId, userId: claims.inviteeId, linkId: claims.partnerLinkId, day: claimDay })
    .from(campaignLinks)
    .innerJoin(campaigns, eq(campaigns.id, campaignLinks.campaignId))
    .innerJoin(claims, and(eq(claims.partnerLinkId, campaignLinks.linkId), inCampaignDays(today)))
    .where(and(eq(campaigns.partnerId, partnerId), eq(campaigns.spendSource, 'manual'), inArray(campaignLinks.campaignId, [...ids]), counts(partnerId)));
}

async function importedLeads(db: Db, partnerId: string, ids: readonly string[], today: string): Promise<Lead[]> {
  const byClick = sql<boolean>`${claims.clickId} = ${campaignAds.externalAdId}`;
  const rows = await db
    .select({ campaignId: campaignAds.campaignId, userId: claims.inviteeId, linkId: claims.partnerLinkId, day: claimDay, byClick })
    .from(campaignAds)
    .innerJoin(campaigns, eq(campaigns.id, campaignAds.campaignId))
    .innerJoin(claims, and(or(eq(claims.clickId, campaignAds.externalAdId), and(isNotNull(campaignAds.linkId), eq(claims.partnerLinkId, campaignAds.linkId))), inCampaignDays(today)))
    .where(and(eq(campaigns.partnerId, partnerId), eq(campaigns.spendSource, 'imported'), inArray(campaignAds.campaignId, [...ids]), counts(partnerId)));
  const best = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const held = best.get(r.userId);
    if (held === undefined || (r.byClick && !held.byClick)) best.set(r.userId, r);
  }
  return [...best.values()].map(({ byClick: _byClick, ...lead }) => lead);
}

/** The leads of the campaigns `ids` of a partner, each user once per campaign. */
export async function leadsOf(db: Db, partnerId: string, ids: readonly string[], today: string): Promise<Lead[]> {
  if (ids.length === 0) return [];
  const [manual, imported] = await Promise.all([manualLeads(db, partnerId, ids, today), importedLeads(db, partnerId, ids, today)]);
  const seen = new Set<string>();
  return [...imported, ...manual].filter((l) => {
    const key = `${l.campaignId}:${l.userId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What a draft would count: the leads through `linkIds` on its days, and the leads before its start with their first and last day. */
export interface LeadPreview {
  inDays: number;
  before: { leads: number; firstDay: string; lastDay: string } | null;
}

/** The leads of the links of a draft on its days and before them, for the "no lead on these days" warning. One statement. */
export async function previewLeads(db: Db, partnerId: string, linkIds: readonly string[], startsOn: string, endsOn: string): Promise<LeadPreview> {
  if (linkIds.length === 0) return { inDays: 0, before: null };
  const [row] = await db
    .select({
      inDays: sql<number>`(count(*) filter (where ${claimDay} >= ${startsOn}))::int`,
      before: sql<number>`(count(*) filter (where ${claimDay} < ${startsOn}))::int`,
      firstDay: sql<string | null>`min(${claimDay}) filter (where ${claimDay} < ${startsOn})`,
      lastDay: sql<string | null>`max(${claimDay}) filter (where ${claimDay} < ${startsOn})`,
    })
    .from(claims)
    .where(and(inArray(claims.partnerLinkId, [...linkIds]), counts(partnerId), lte(claimDay, endsOn)));
  const before = row?.before ?? 0;
  return { inDays: row?.inDays ?? 0, before: before > 0 && row?.firstDay && row.lastDay ? { leads: before, firstDay: row.firstDay, lastDay: row.lastDay } : null };
}

/** Per manual campaign: the last UTC day through today on which one of its links had a lead outside its days. */
export async function lastLeadOutside(db: Db, partnerId: string, ids: readonly string[], today: string): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ campaignId: campaignLinks.campaignId, day: sql<string>`max(${claimDay})` })
    .from(campaignLinks)
    .innerJoin(campaigns, eq(campaigns.id, campaignLinks.campaignId))
    .innerJoin(claims, eq(claims.partnerLinkId, campaignLinks.linkId))
    .where(and(eq(campaigns.partnerId, partnerId), eq(campaigns.spendSource, 'manual'), inArray(campaignLinks.campaignId, [...ids]), counts(partnerId), lte(claimDay, today), sql`not (${inCampaignDays(today)})`))
    .groupBy(campaignLinks.campaignId);
  return new Map(rows.map((r) => [r.campaignId, r.day]));
}
