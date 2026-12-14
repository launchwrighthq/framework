// The checks of a campaign write: the draft, the links of the partner, and the overlap rule. A link
// sits in no two campaigns whose days overlap; an archived campaign counts, as its leads stay its own.
import type { Db } from '@launchwrighthq/db';
import { and, eq, gte, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import { campaignLinks, campaigns, type CampaignSplit, links } from '../schema.mts';
import { daysBetween, isDay, type SpendEntry } from './campaign-spend.mts';
import { partnerError } from './errors.mts';

export const CAMPAIGN_NAME_MAX = 60;
export const CAMPAIGN_LINKS_MAX = 50;
/** The longest span of a campaign, start to end or to today while it runs: two years. */
export const CAMPAIGN_DAYS_MAX = 731;
/** The most spend days of one write: a leap year. */
export const CAMPAIGN_SPEND_DAYS_MAX = 366;
/** The largest amount of one figure or one day, in minor units: 40 digits. */
export const CAMPAIGN_AMOUNT_MAX = 10n ** 40n - 1n;

/** What the dialog sends. Days are UTC `YYYY-MM-DD`; a null end runs open. */
export interface CampaignDraft {
  name: string;
  linkIds: string[];
  startsOn: string;
  endsOn: string | null;
  currency: string;
  split: CampaignSplit;
  /** The figure of an `even` campaign in minor units of `currency`: a budget with an end, the spend so far without one. */
  amountMinor?: bigint | undefined;
  /** The days of a `daily` campaign in minor units of `currency`. Absent on an edit: the stored days inside the new days stay. */
  days?: Array<{ day: string; amountMinor: bigint }> | undefined;
}

/** The days a campaign covers. */
export interface CampaignDays {
  startsOn: string;
  endsOn: string | null;
}

export const campaignRefusal = (code: string, message: string, context: Record<string, unknown> = {}) => partnerError(400, `partners.campaign.${code}`, message, context);

const isAmount = (n: bigint): boolean => n >= 0n && n <= CAMPAIGN_AMOUNT_MAX;

/** Refuses a bad day, an end before the start, or a span over `CAMPAIGN_DAYS_MAX`. */
export function checkDays(d: CampaignDays, today: string): void {
  if (!isDay(d.startsOn) || (d.endsOn !== null && !isDay(d.endsOn))) throw campaignRefusal('days', 'A day is YYYY-MM-DD.', { startsOn: d.startsOn, endsOn: d.endsOn });
  if (d.endsOn !== null && d.endsOn < d.startsOn) throw campaignRefusal('days', 'The end is before the start.', { startsOn: d.startsOn, endsOn: d.endsOn });
  const last = d.endsOn ?? (today > d.startsOn ? today : d.startsOn);
  if (daysBetween(d.startsOn, last) + 1 > CAMPAIGN_DAYS_MAX) throw campaignRefusal('days', `A campaign covers ${CAMPAIGN_DAYS_MAX} days at most.`, { max: CAMPAIGN_DAYS_MAX });
}

/** True for a day of `d` that is not after `today`. */
export const spendDayOf = (d: CampaignDays, day: string, today: string): boolean => day >= d.startsOn && day <= today && (d.endsOn === null || day <= d.endsOn);

/** Refuses a bad entry list: a bad day or amount, a repeated day, or too many days. */
export function checkEntries(entries: readonly SpendEntry[]): void {
  if (entries.length > CAMPAIGN_SPEND_DAYS_MAX) throw campaignRefusal('spend', `A write holds ${CAMPAIGN_SPEND_DAYS_MAX} days at most.`, { max: CAMPAIGN_SPEND_DAYS_MAX });
  const bad = entries.filter((e) => !isDay(e.day) || !isAmount(e.amountMinor) || !/^[A-Z]{3}$/.test(e.currency)).map((e) => e.day);
  if (bad.length > 0) throw campaignRefusal('spend', 'A spend day has a bad day, currency or amount.', { days: bad });
  if (new Set(entries.map((e) => e.day)).size !== entries.length) throw campaignRefusal('spend', 'A day comes twice.');
}

/** Refuses a bad name, bad days, bad links or a bad figure. Gives the trimmed name. */
export function checkDraft(d: CampaignDraft, today: string): string {
  const name = d.name.trim();
  if (name.length < 1 || name.length > CAMPAIGN_NAME_MAX) throw campaignRefusal('name', `A campaign name has 1 to ${CAMPAIGN_NAME_MAX} characters.`);
  checkDays(d, today);
  if (d.linkIds.length < 1 || d.linkIds.length > CAMPAIGN_LINKS_MAX) throw campaignRefusal('links', `A campaign has 1 to ${CAMPAIGN_LINKS_MAX} links.`, { max: CAMPAIGN_LINKS_MAX });
  if (!/^[A-Z]{3}$/.test(d.currency)) throw campaignRefusal('currency', `Currency ${d.currency} is not a three-letter code.`);
  if (d.split === 'even' && !isAmount(d.amountMinor ?? 0n)) throw campaignRefusal('spend', 'The figure is not a whole amount of minor units.');
  const days = d.days ?? [];
  checkEntries(days.map((r) => ({ ...r, currency: d.currency })));
  const outside = days.filter((r) => !spendDayOf(d, r.day, today)).map((r) => r.day);
  if (outside.length > 0) throw campaignRefusal('days', 'A spend day is outside the campaign or after today.', { days: outside });
  return name;
}

/** The ids of `linkIds`: each must be a live link of the partner, or a link the campaign already holds. */
export async function checkLinks(tx: Db, partnerId: string, linkIds: readonly string[], held: ReadonlySet<string>): Promise<string[]> {
  const wanted = [...new Set(linkIds)];
  const rows = await tx
    .select({ id: links.id, archivedAt: links.archivedAt })
    .from(links)
    .where(and(eq(links.partnerId, partnerId), inArray(links.id, wanted)));
  const usable = new Set(rows.filter((r) => r.archivedAt === null || held.has(r.id)).map((r) => r.id));
  const missing = wanted.filter((id) => !usable.has(id));
  if (missing.length > 0) throw campaignRefusal('links', 'A link is not a live link of the partner.', { links: missing });
  return wanted;
}

/** Refuses with 409 when another campaign of the partner holds one of `linkIds` on a day of `d`. */
export async function refuseOverlap(tx: Db, partnerId: string, linkIds: readonly string[], d: CampaignDays, self?: string): Promise<void> {
  const [clash] = await tx
    .select({ id: campaigns.id, name: campaigns.name, linkId: campaignLinks.linkId, archivedAt: campaigns.archivedAt })
    .from(campaigns)
    .innerJoin(campaignLinks, eq(campaignLinks.campaignId, campaigns.id))
    .where(
      and(
        eq(campaigns.partnerId, partnerId),
        inArray(campaignLinks.linkId, [...linkIds]),
        self === undefined ? undefined : ne(campaigns.id, self),
        or(isNull(campaigns.endsOn), gte(campaigns.endsOn, d.startsOn)),
        d.endsOn === null ? undefined : lte(campaigns.startsOn, d.endsOn),
      ),
    )
    .orderBy(campaigns.startsOn)
    .limit(1);
  if (clash !== undefined) {
    throw partnerError(409, 'partners.campaign.overlap', `A link is in the campaign ${clash.name} on some of these days.`, {
      campaign: clash.id,
      name: clash.name,
      link: clash.linkId,
      archived: clash.archivedAt !== null,
    });
  }
}
