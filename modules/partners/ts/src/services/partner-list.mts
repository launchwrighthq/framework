// The list reads of the partners: a page with the owner and the count of live members, and the
// names and emails of users for the rows that show them.
import { users } from '@launchwrighthq/auth';
import { type Db, likeContains } from '@launchwrighthq/db';
import { and, asc, count, desc, eq, ilike, inArray, isNull, ne, or, type SQL } from 'drizzle-orm';
import { members, type PartnerRow, partners } from '../schema.mts';

/** A partner list row with its owner. */
export interface PartnerListRow extends PartnerRow {
  ownerName: string | null;
  ownerEmail: string | null;
  members: number;
}

/** The states of the list filter: `live` is `active` and `inactive`. */
export const PARTNER_STATES = ['live', 'active', 'inactive', 'removed', 'all'] as const;
export type PartnerStateFilter = (typeof PARTNER_STATES)[number];

export interface PartnerPageQuery {
  state?: PartnerStateFilter;
  /** A part of the name, the slug, the owner name or the owner email. */
  q?: string;
  page: number;
  pageSize: number;
}

/** The name and the email of a user. */
export interface Person {
  name: string | null;
  email: string | null;
}

function stateWhere(state: PartnerStateFilter): SQL | undefined {
  if (state === 'all') return undefined;
  if (state === 'live') return ne(partners.status, 'removed');
  return eq(partners.status, state);
}

function searchWhere(q: string | undefined): SQL | undefined {
  const term = q?.trim();
  if (!term) return undefined;
  const like = likeContains(term);
  return or(ilike(partners.name, like), ilike(partners.slug, like), ilike(users.displayName, like), ilike(users.email, like));
}

/** A page of partners, newest first, with the owner and the count of live members. */
export async function pagePartners(db: Db, tenantId: string, query: PartnerPageQuery): Promise<{ rows: PartnerListRow[]; total: number }> {
  const where = and(eq(partners.tenantId, tenantId), stateWhere(query.state ?? 'live'), searchWhere(query.q));
  const memberCount = db
    .select({ partnerId: members.partnerId, n: count().as('n') })
    .from(members)
    .where(and(eq(members.tenantId, tenantId), isNull(members.removedAt)))
    .groupBy(members.partnerId)
    .as('member_count');
  const [rows, [total]] = await Promise.all([
    db
      .select({ p: partners, ownerName: users.displayName, ownerEmail: users.email, n: memberCount.n })
      .from(partners)
      .leftJoin(users, eq(users.id, partners.ownerId))
      .leftJoin(memberCount, eq(memberCount.partnerId, partners.id))
      .where(where)
      .orderBy(desc(partners.createdAt), asc(partners.slug))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ n: count() }).from(partners).leftJoin(users, eq(users.id, partners.ownerId)).where(where),
  ]);
  return {
    rows: rows.map((r) => ({ ...r.p, ownerName: r.ownerName || null, ownerEmail: r.ownerEmail ?? null, members: Number(r.n ?? 0) })),
    total: total?.n ?? 0,
  };
}

/** The names and emails of users, by id. */
export async function peopleOf(db: Db, tenantId: string, ids: readonly string[]): Promise<Map<string, Person>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, name: users.displayName, email: users.email })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, [...ids])));
  return new Map(rows.map((r) => [r.id, { name: r.name || null, email: r.email }]));
}
