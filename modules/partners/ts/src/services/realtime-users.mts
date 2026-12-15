// Which online users belong to one partner, and their sources: the link of the claim with its kind,
// the channel (the `utm_source` parameter of the arrival), the campaign that owns the lead and the
// country of the first device. A user counts for a partner through a claim on one of its links
// that is not rejected, as on the Users page.
import { devices } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { campaigns, links } from '../schema.mts';
import { leadsOf } from './campaign-attribution.mts';

/** The ids that one `in` list holds. */
const CHUNK = 1_000;

export interface PartnerOnlineUser {
  userId: string;
  linkId: string;
  linkName: string;
  linkCode: number;
  /** `direct`, `landing` or `bot`. */
  linkKind: string;
  /** The `utm_source` of the arrival, else null. */
  channel: string | null;
}

/** A user id is a uuid. A presence actor of another shape is no user of a partner. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const chunks = <T,>(items: readonly T[]): T[][] => Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) => items.slice(i * CHUNK, (i + 1) * CHUNK));

/** The users of `userIds` that belong to the partner, narrowed to the links of `linkIds` when it is set. */
export async function partnerUsersOf(db: Db, partnerId: string, userIds: readonly string[], linkIds: readonly string[] | null): Promise<PartnerOnlineUser[]> {
  const parts = await Promise.all(
    chunks(userIds.filter((id) => UUID.test(id))).map((ids) =>
      db
        .select({ userId: claims.inviteeId, linkId: links.id, linkName: links.name, linkCode: links.code, linkKind: links.kind, params: claims.params })
        .from(claims)
        .innerJoin(links, eq(links.id, claims.partnerLinkId))
        .where(and(eq(links.partnerId, partnerId), inArray(claims.inviteeId, ids), ne(claims.state, 'rejected'), linkIds === null ? undefined : inArray(links.id, [...linkIds]))),
    ),
  );
  return parts.flat().map((r) => {
    const source = r.params?.['utm_source']?.trim().toLowerCase();
    return { userId: r.userId, linkId: r.linkId, linkName: r.linkName, linkCode: r.linkCode, linkKind: r.linkKind, channel: source === undefined || source === '' ? null : source };
  });
}

/** The country code of the first device of each user. A user without one is absent. */
export async function firstCountriesOf(db: Db, userIds: readonly string[]): Promise<Map<string, string>> {
  const parts = await Promise.all(
    chunks(userIds).map((ids) =>
      db
        .selectDistinctOn([devices.userId], { userId: devices.userId, country: sql<string | null>`${devices.firstPlace}->>'country'` })
        .from(devices)
        .where(and(inArray(devices.userId, ids), isNotNull(devices.userId)))
        .orderBy(devices.userId, asc(devices.firstSeenAt)),
    ),
  );
  const out = new Map<string, string>();
  for (const r of parts.flat()) if (r.userId !== null && typeof r.country === 'string' && r.country !== '') out.set(r.userId, r.country.toUpperCase());
  return out;
}

/** The campaign that owns each user as a lead, with its name. A user of no campaign is absent. */
export async function campaignsOfUsers(db: Db, partnerId: string, userIds: readonly string[], today: string): Promise<Map<string, { id: string; name: string }>> {
  const out = new Map<string, { id: string; name: string }>();
  if (userIds.length === 0) return out;
  const rows = await db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(eq(campaigns.partnerId, partnerId));
  if (rows.length === 0) return out;
  const names = new Map(rows.map((r) => [r.id, r.name]));
  const wanted = new Set(userIds);
  for (const lead of await leadsOf(db, partnerId, [...names.keys()], today)) {
    if (!wanted.has(lead.userId) || out.has(lead.userId)) continue;
    out.set(lead.userId, { id: lead.campaignId, name: names.get(lead.campaignId) ?? lead.campaignId });
  }
  return out;
}
