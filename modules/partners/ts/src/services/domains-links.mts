// The domain of a partner link: the choices of the link dialog, the least used domain of ours, and
// the write that names a domain for a link. A write holds the domain row with a key share lock, and
// a remove holds it for update, so a link never names a domain that a remove just took away.
import type { Db } from '@launchwrighthq/db';
import { and, asc, count, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { domainLinks, domains, links, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';

/** One choice of the link dialog. Only a live domain can be picked. */
export interface DomainOption {
  id: string;
  hostname: string;
  /** `ours`: a domain of the product; `yours`: the partner's own. */
  owner: 'ours' | 'yours';
  live: boolean;
}

/** The domain of one link. */
export interface LinkDomain {
  domainId: string;
  hostname: string;
  state: string;
}

/** The links that use each domain, deleted links left out. */
export async function liveLinkCounts(db: Db, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: domainLinks.domainId, n: count() })
    .from(domainLinks)
    .innerJoin(links, eq(links.id, domainLinks.linkId))
    .where(and(inArray(domainLinks.domainId, [...ids]), isNull(links.archivedAt)))
    .groupBy(domainLinks.domainId);
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

const unusable = (domainId: string): never => {
  throw partnerError(400, 'partners.domain.unusable', 'Pick a live domain of the product or one of your own.', { domainId });
};

export class DomainLinks {
  constructor(private readonly db: Db) {}

  /** The domains that a link of the partner may name: ours, then its own, oldest first. Failed ones are left out. */
  async options(partner: PartnerRow): Promise<DomainOption[]> {
    const rows = await this.db
      .select({ id: domains.id, hostname: domains.hostname, partnerId: domains.partnerId, state: domains.state })
      .from(domains)
      .where(and(eq(domains.tenantId, partner.tenantId), ne(domains.state, 'failed'), or(isNull(domains.partnerId), eq(domains.partnerId, partner.id))))
      .orderBy(asc(domains.createdAt), asc(domains.hostname));
    const option = (r: (typeof rows)[number]): DomainOption => ({ id: r.id, hostname: r.hostname, owner: r.partnerId === null ? 'ours' : 'yours', live: r.state === 'live' });
    return [...rows.filter((r) => r.partnerId === null).map(option), ...rows.filter((r) => r.partnerId !== null).map(option)];
  }

  /** Our live domain with the fewest links, the oldest on a tie. Null when the tenant has none. */
  async leastUsed(tenantId: string, db: Db = this.db): Promise<string | null> {
    const used = count(links.id);
    const [row] = await db
      .select({ id: domains.id, used })
      .from(domains)
      .leftJoin(domainLinks, eq(domainLinks.domainId, domains.id))
      .leftJoin(links, and(eq(links.id, domainLinks.linkId), isNull(links.archivedAt)))
      .where(and(eq(domains.tenantId, tenantId), eq(domains.state, 'live'), isNull(domains.partnerId)))
      .groupBy(domains.id, domains.createdAt)
      .orderBy(asc(used), asc(domains.createdAt), asc(domains.id))
      .limit(1);
    return row?.id ?? null;
  }

  /**
   * Names the domain of a link of the partner in `tx`: an id picks that domain, `undefined` the
   * least used domain of ours, null none. A picked domain must be live, and ours or the partner's
   * own, else 400 `partners.domain.unusable`. Gives the domain id.
   */
  async assign(partner: PartnerRow, linkId: string, choice: string | null | undefined, opts: { tx: Db }): Promise<string | null> {
    const { tx } = opts;
    const [link] = await tx.select({ id: links.id }).from(links).where(and(eq(links.id, linkId), eq(links.partnerId, partner.id)));
    if (link === undefined) throw partnerError(404, 'partners.link.unknown', 'No such link.', { linkId });
    const domainId = choice === undefined ? await this.leastUsed(partner.tenantId, tx) : choice;
    if (domainId === null) {
      await tx.delete(domainLinks).where(eq(domainLinks.linkId, linkId));
      return null;
    }
    const [held] = await tx
      .select({ tenantId: domains.tenantId, partnerId: domains.partnerId, state: domains.state })
      .from(domains)
      .where(eq(domains.id, domainId))
      .for('key share');
    if (held === undefined || held.tenantId !== partner.tenantId || held.state !== 'live' || (held.partnerId !== null && held.partnerId !== partner.id)) unusable(domainId);
    await tx
      .insert(domainLinks)
      .values({ tenantId: partner.tenantId, domainId, linkId })
      .onConflictDoUpdate({ target: domainLinks.linkId, set: { domainId } });
    return domainId;
  }

  /** The domain of each link by link id. A link with no domain is absent. */
  async ofLinks(linkIds: readonly string[], db: Db = this.db): Promise<Map<string, LinkDomain>> {
    if (linkIds.length === 0) return new Map();
    const rows = await db
      .select({ linkId: domainLinks.linkId, domainId: domains.id, hostname: domains.hostname, state: domains.state })
      .from(domainLinks)
      .innerJoin(domains, eq(domains.id, domainLinks.domainId))
      .where(inArray(domainLinks.linkId, [...linkIds]));
    return new Map(rows.map(({ linkId, ...d }) => [linkId, d]));
  }
}
