// The figures of each link of a partner in a window: opens, new users, users who met a goal, the
// revenue in the currency of the partner, the last fact, and the claims that lack a required
// parameter. The revenue sums the `user.paid` facts.
import type { Db } from '@launchwrighthq/db';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, count, eq, gte, inArray, lt, max, type SQL, sql } from 'drizzle-orm';
import { facts, type LinkRow, type PartnerRow } from '../schema.mts';
import type { Window } from './facts-range.mts';
import { goalFacts } from './figure-marks.mts';

export interface LinkCounts {
  opens: number;
  newUsers: number;
  goalMet: number;
  revenueMinor: number;
  /** The newest fact of the link, at any time. */
  lastEventAt: Date | null;
  /** The claims in the window that lack a required parameter. */
  missingParams: number;
}

const EMPTY: LinkCounts = { opens: 0, newUsers: 0, goalMet: 0, revenueMinor: 0, lastEventAt: null, missingParams: 0 };

function inWindow(column: typeof facts.createdAt | typeof claims.claimedAt, w: Window): SQL | undefined {
  return and(w.from === null ? undefined : gte(column, w.from), w.to === null ? undefined : lt(column, w.to));
}

/** The query names that a link requires: the source of each enabled required row. */
const requiredSources = (l: LinkRow): string[] => l.params.filter((p) => p.enabled && p.required).map((p) => p.from ?? p.name);

async function missingOf(db: Db, link: LinkRow, w: Window): Promise<number> {
  const names = requiredSources(link);
  if (names.length === 0) return 0;
  // The names pass the parameter rule of links-rules.mts: letters, digits and `_` only.
  const [row] = await db
    .select({ n: count() })
    .from(claims)
    .where(and(eq(claims.partnerLinkId, link.id), inWindow(claims.claimedAt, w), sql`not (coalesce(${claims.params}, '{}'::jsonb) ?& ${`{${names.join(',')}}`}::text[])`));
  return row?.n ?? 0;
}

/** The figures of each link. `hidden` names the fact kinds that the viewer may not see. */
export async function linkCounts(db: Db, partner: PartnerRow, rows: readonly LinkRow[], w: Window, hidden: ReadonlySet<string>): Promise<Map<string, LinkCounts>> {
  const ids = rows.map((l) => l.id);
  const out = new Map<string, LinkCounts>(ids.map((id) => [id, { ...EMPTY }]));
  if (ids.length === 0) return out;
  const [figures, last, joined] = await Promise.all([
    db
      .select({
        linkId: facts.linkId,
        opens: sql<number>`(count(*) filter (where ${facts.kind} = 'link.clicked'))::int`,
        goalMet: sql<number>`(count(distinct ${facts.userId}) filter (where ${goalFacts(hidden)}))::int`,
        revenue: sql<string>`coalesce(sum((${facts.payload}->>'amountMinor')::bigint) filter (where ${facts.kind} = 'user.paid' and ${facts.payload}->>'currency' = ${partner.currency}), 0)`,
      })
      .from(facts)
      .where(and(eq(facts.partnerId, partner.id), inArray(facts.linkId, ids), inWindow(facts.createdAt, w)))
      .groupBy(facts.linkId),
    db
      .select({ linkId: facts.linkId, at: max(facts.createdAt) })
      .from(facts)
      .where(and(eq(facts.partnerId, partner.id), inArray(facts.linkId, ids)))
      .groupBy(facts.linkId),
    db
      .select({ linkId: claims.partnerLinkId, n: count() })
      .from(claims)
      .where(and(inArray(claims.partnerLinkId, ids), inWindow(claims.claimedAt, w)))
      .groupBy(claims.partnerLinkId),
  ]);
  const at = (id: string | null): LinkCounts | undefined => (id === null ? undefined : out.get(id));
  for (const f of figures) Object.assign(at(f.linkId) ?? {}, { opens: f.opens, goalMet: f.goalMet, revenueMinor: Number(f.revenue) });
  for (const l of last) Object.assign(at(l.linkId) ?? {}, { lastEventAt: l.at });
  for (const j of joined) Object.assign(at(j.linkId) ?? {}, { newUsers: j.n });
  for (const link of rows) Object.assign(out.get(link.id) ?? {}, { missingParams: await missingOf(db, link, w) });
  return out;
}
