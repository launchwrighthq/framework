// The users of a partner: each person with a claim through one of its links that is not rejected,
// with the link, the click id, the country of the first device, the goals met, the UTM values,
// the payments in the currency of the partner and the columns of the product.
import { devices, users } from '@launchwrighthq/auth/schema';
import { asTenant, type Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, asc, count, desc, eq, exists, gte, ilike, inArray, isNotNull, like, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { facts, links, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { goalKind, goalNumberOf } from './facts-kinds.mts';
import type { Window } from './facts-range.mts';
import type { UserColumn } from './registries.mts';

export interface UserQuery {
  window: Window;
  linkId?: string;
  /** Users who met this goal. */
  goal?: number;
  /** A part of the name or the email, or a whole click id. */
  q?: string;
  page: number;
  pageSize: number;
}

export interface PartnerUserRow {
  userId: string;
  name: string | null;
  email: string | null;
  joinedAt: Date;
  linkId: string;
  linkCode: number;
  linkName: string;
  clickId: string | null;
  country: string | null;
  goals: number[];
  utm: Record<string, string>;
  /** The payments in the currency of the partner, in minor units. */
  paidMinor: number;
  /** The value of each product column by its name. */
  columns: Record<string, string | number>;
}

const base = {
  userId: claims.inviteeId,
  name: users.displayName,
  email: users.email,
  joinedAt: claims.claimedAt,
  linkId: links.id,
  linkCode: links.code,
  linkName: links.name,
  clickId: claims.clickId,
  params: claims.params,
};

interface BaseRow {
  userId: string;
  name: string;
  email: string | null;
  joinedAt: Date;
  linkId: string;
  linkCode: number;
  linkName: string;
  clickId: string | null;
  params: Record<string, string> | null;
}

const utmOf = (params: Record<string, string> | null): Record<string, string> => Object.fromEntries(Object.entries(params ?? {}).filter(([k]) => k.startsWith('utm_')));

export class PartnerUserService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { columns: NamedRegistry<UserColumn> },
  ) {}

  private where(partner: PartnerRow, q: Omit<UserQuery, 'page' | 'pageSize'>): SQL | undefined {
    const text = q.q?.trim() ?? '';
    return and(
      eq(links.partnerId, partner.id),
      ne(claims.state, 'rejected'),
      q.window.from === null ? undefined : gte(claims.claimedAt, q.window.from),
      q.window.to === null ? undefined : lt(claims.claimedAt, q.window.to),
      q.linkId === undefined ? undefined : eq(links.id, q.linkId),
      text === '' ? undefined : or(ilike(users.displayName, `%${text}%`), ilike(users.email, `%${text}%`), eq(claims.clickId, text)),
      q.goal === undefined
        ? undefined
        : exists(
            this.db
              .select({ id: facts.id })
              .from(facts)
              .where(and(eq(facts.partnerId, partner.id), eq(facts.userId, claims.inviteeId), eq(facts.kind, goalKind(q.goal)))),
          ),
    );
  }

  private from() {
    return this.db.select(base).from(claims).innerJoin(links, eq(links.id, claims.partnerLinkId)).innerJoin(users, eq(users.id, claims.inviteeId));
  }

  /** One page of the users of a partner, the newest first, and the count of all that match. */
  async list(partner: PartnerRow, q: UserQuery): Promise<{ rows: PartnerUserRow[]; total: number }> {
    const where = this.where(partner, q);
    const [rows, [total]] = await Promise.all([
      this.from()
        .where(where)
        .orderBy(desc(claims.claimedAt), desc(claims.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: count() }).from(claims).innerJoin(links, eq(links.id, claims.partnerLinkId)).innerJoin(users, eq(users.id, claims.inviteeId)).where(where),
    ]);
    return { rows: await this.complete(partner, rows), total: total?.n ?? 0 };
  }

  /** One user of a partner, or 404 `partners.user.unknown`. */
  async get(partner: PartnerRow, userId: string): Promise<PartnerUserRow> {
    const rows = await this.from()
      .where(and(this.where(partner, { window: { from: null, to: null } }), eq(claims.inviteeId, userId)))
      .limit(1);
    const [row] = await this.complete(partner, rows);
    if (row === undefined) throw partnerError(404, 'partners.user.unknown', 'No such user of this partner.', { user: userId });
    return row;
  }

  /** The goals, the payments, the country and the product columns of a page of users. */
  private async complete(partner: PartnerRow, rows: BaseRow[]): Promise<PartnerUserRow[]> {
    const ids = rows.map((r) => r.userId);
    if (ids.length === 0) return [];
    const [goalRows, paidRows, countryRows, columns] = await Promise.all([
      this.db
        .select({ userId: facts.userId, kind: facts.kind })
        .from(facts)
        .where(and(eq(facts.partnerId, partner.id), inArray(facts.userId, ids), like(facts.kind, 'goal.%'))),
      this.db
        .select({ userId: facts.userId, sum: sql<string>`sum((${facts.payload}->>'amountMinor')::bigint)` })
        .from(facts)
        .where(and(eq(facts.partnerId, partner.id), inArray(facts.userId, ids), eq(facts.kind, 'user.paid'), sql`${facts.payload}->>'currency' = ${partner.currency}`))
        .groupBy(facts.userId),
      this.db
        .selectDistinctOn([devices.userId], { userId: devices.userId, country: sql<string | null>`${devices.firstPlace}->>'country'` })
        .from(devices)
        .where(and(inArray(devices.userId, ids), isNotNull(devices.userId)))
        .orderBy(devices.userId, asc(devices.firstSeenAt)),
      this.columns(partner.tenantId, ids),
    ]);
    const goalsOf = new Map<string, number[]>();
    for (const g of goalRows) goalsOf.set(g.userId as string, [...(goalsOf.get(g.userId as string) ?? []), goalNumberOf(g.kind) as number].sort((a, b) => a - b));
    const paid = new Map(paidRows.map((p) => [p.userId as string, Number(p.sum)]));
    const country = new Map(countryRows.map((c) => [c.userId as string, c.country]));
    return rows.map((r) => {
      const id = r.userId;
      return {
        userId: id,
        name: r.name === '' ? null : r.name,
        email: r.email,
        joinedAt: r.joinedAt,
        linkId: r.linkId,
        linkCode: r.linkCode,
        linkName: r.linkName,
        clickId: r.clickId,
        country: country.get(id) ?? null,
        goals: goalsOf.get(id) ?? [],
        utm: utmOf(r.params),
        paidMinor: paid.get(id) ?? 0,
        columns: Object.fromEntries([...columns].flatMap(([name, values]) => (values.has(id) ? [[name, values.get(id) as string | number]] : []))),
      };
    });
  }

  private async columns(tenantId: string, ids: readonly string[]): Promise<Map<string, Map<string, string | number>>> {
    const out = new Map<string, Map<string, string | number>>();
    for (const column of this.deps.columns.list()) out.set(column.name, await asTenant(tenantId, () => column.read({ db: this.db, tenantId }, ids)));
    return out;
  }
}
