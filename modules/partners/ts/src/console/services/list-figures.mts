// The program figures of the rows of the Partners list, one query per figure over the ids of the
// page. A user of a partner is a claim through one of its links that is not rejected, as on the
// Users tab. Gross sums the `user.paid` facts in the currency of the partner, which the Payments
// page shows as Net revenue. Net takes off the payments with a `user.refunded` fact.
import { users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { facts, integrations, links, type PartnerRow, partners } from '../../schema.mts';

export interface PartnerListFigures {
  /** The links that are not deleted. */
  links: number;
  users: number;
  /** The names of the active integrations, the oldest first. */
  integrations: string[];
  /** The offer kinds of the live links. Empty for a house partner or with the offers switch off. */
  offers: string[];
  grossMinor: number;
  netMinor: number;
}

export const NO_FIGURES: PartnerListFigures = { links: 0, users: 0, integrations: [], offers: [], grossMinor: 0, netMinor: 0 };

async function linksOf(db: Db, ids: string[]) {
  return db
    .select({
      partnerId: links.partnerId,
      n: sql<number>`count(*)::int`,
      kinds: sql<string[]>`coalesce(json_agg(distinct ${links.offer}->>'kind') filter (where ${links.offer} is not null), '[]'::json)`,
    })
    .from(links)
    .where(and(inArray(links.partnerId, ids), isNull(links.archivedAt)))
    .groupBy(links.partnerId);
}

async function usersOf(db: Db, ids: string[]) {
  return db
    .select({ partnerId: links.partnerId, n: count() })
    .from(claims)
    .innerJoin(links, eq(links.id, claims.partnerLinkId))
    .innerJoin(users, eq(users.id, claims.inviteeId))
    .where(and(inArray(links.partnerId, ids), ne(claims.state, 'rejected')))
    .groupBy(links.partnerId);
}

async function integrationsOf(db: Db, ids: string[]) {
  return db
    .select({ partnerId: integrations.partnerId, name: integrations.name })
    .from(integrations)
    .where(and(inArray(integrations.partnerId, ids), isNull(integrations.removedAt), eq(integrations.active, true)))
    .orderBy(asc(integrations.createdAt), asc(integrations.id));
}

async function revenueOf(db: Db, ids: string[]) {
  const refund = alias(facts, 'refund');
  const amount = sql`(${facts.payload}->>'amountMinor')::bigint`;
  return db
    .select({
      partnerId: facts.partnerId,
      gross: sql<string>`coalesce(sum(${amount}), 0)`,
      refunded: sql<string>`coalesce(sum(${amount}) filter (where ${refund.id} is not null), 0)`,
    })
    .from(facts)
    .innerJoin(partners, eq(partners.id, facts.partnerId))
    .leftJoin(refund, and(eq(refund.partnerId, facts.partnerId), eq(refund.kind, 'user.refunded'), eq(refund.subject, facts.subject)))
    .where(and(inArray(facts.partnerId, ids), eq(facts.kind, 'user.paid'), sql`${facts.payload}->>'currency' = ${partners.currency}`))
    .groupBy(facts.partnerId);
}

/** The figures of each partner by id. A partner with no row of a figure reads 0 or empty. */
export async function partnerListFigures(db: Db, rows: readonly Pick<PartnerRow, 'id' | 'house' | 'offersEnabled'>[]): Promise<Map<string, PartnerListFigures>> {
  const out = new Map<string, PartnerListFigures>(rows.map((r) => [r.id, { ...NO_FIGURES, integrations: [], offers: [] }]));
  const ids = [...out.keys()];
  if (ids.length === 0) return out;
  const [linkRows, userRows, integrationRows, revenueRows] = await Promise.all([linksOf(db, ids), usersOf(db, ids), integrationsOf(db, ids), revenueOf(db, ids)]);
  const offering = new Set(rows.filter((r) => !r.house && r.offersEnabled).map((r) => r.id));
  for (const l of linkRows) Object.assign(out.get(l.partnerId) ?? {}, { links: l.n, offers: offering.has(l.partnerId) ? [...l.kinds].sort() : [] });
  for (const u of userRows) Object.assign(out.get(u.partnerId) ?? {}, { users: u.n });
  for (const i of integrationRows) out.get(i.partnerId)?.integrations.push(i.name);
  for (const r of revenueRows) Object.assign(out.get(r.partnerId) ?? {}, { grossMinor: Number(r.gross), netMinor: Number(r.gross) - Number(r.refunded) });
  return out;
}
