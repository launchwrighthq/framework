// The tracking links of a partner. Each link holds a link of kind `partner` of `referrals`, made in
// the same transaction, so a claim through its token names the link. A link is deleted softly and
// restored; a link that nobody opened and nobody joined through can also be purged.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import type { LinkService, NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, asc, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { facts, type LinkGoalPrompt, type LinkOffer, type LinkParam, type LinkRow, type LinkTarget, links, type PartnerRow, partners, type TrackingLinkKind } from '../schema.mts';
import { partnerError, partnerMissing } from './errors.mts';
import { checkGateCounter } from './counters.mts';
import { checkGoalPrompt, checkLinkName, checkOffer, checkParams, checkTarget } from './links-rules.mts';
import { DEFAULT_LINK_PARAMS } from './links-params.mts';
import { purgeLink } from './link-purge.mts';
import type { DomainLinks } from './domains-links.mts';
import type { ContentTarget, OfferKind, UsageCounter } from './registries.mts';

/** The most live links of a partner whose `max_links` is null. */
export const LINKS_MAX = 100;

export interface LinkInput {
  name: string;
  kind?: TrackingLinkKind;
  target?: LinkTarget | null;
  offer?: LinkOffer | null;
  goalPrompt?: LinkGoalPrompt | null;
  params?: LinkParam[];
  /** The domain of the link: a domain id, `auto` for the least used domain of ours, null for none. Absent: no change. */
  domain?: string | null;
}

export type LinkPatch = Partial<Omit<LinkInput, 'kind'>>;

export interface PartnerLinkDeps {
  referrals: LinkService;
  targets: NamedRegistry<ContentTarget>;
  offers: NamedRegistry<OfferKind>;
  counters: NamedRegistry<UsageCounter>;
  audit: () => AuditLog;
  clock?: Clock;
  /** The domain choice of a link. Absent or undefined: the domains part is off, and only `null` or `auto` is a valid domain. */
  domains?: () => DomainLinks | undefined;
}

/** The kinds that `create` makes. A bot link names its bot, so the bot link service makes it. */
const MADE_KINDS: readonly TrackingLinkKind[] = ['direct', 'landing'];

const snapshot = (l: LinkRow): Record<string, unknown> => ({ code: l.code, name: l.name, kind: l.kind, target: l.target, offer: l.offer, params: l.params, archived: l.archivedAt !== null });

/** Takes the partner row until the transaction ends and refuses a live link past the cap that this row holds. */
async function takeLinkRoom(tx: Db, { id, tenantId }: Pick<PartnerRow, 'id' | 'tenantId'>, capOf: (partner: PartnerRow) => number): Promise<void> {
  const [row] = await tx.select().from(partners).where(and(eq(partners.tenantId, tenantId), eq(partners.id, id))).for('update');
  if (row === undefined) throw partnerMissing(id);
  const cap = capOf(row);
  const [live] = await tx
    .select({ n: count() })
    .from(links)
    .where(and(eq(links.tenantId, tenantId), eq(links.partnerId, id), isNull(links.archivedAt)));
  if ((live?.n ?? 0) >= cap) throw partnerError(409, 'partners.link.cap', `A partner has ${cap} links at most.`, { max: cap });
}

/** The next code of a partner, under the lock of its row. The row keeps the highest code that it gave, so no code comes back after a purge. */
async function nextCode(tx: Db, { id, tenantId }: Pick<PartnerRow, 'id' | 'tenantId'>): Promise<number> {
  const top = sql`(select coalesce(max(l.code), 0) from ${links} l where l.tenant_id = ${tenantId} and l.partner_id = ${id})`;
  const [row] = await tx
    .update(partners)
    .set({ lastLinkCode: sql`greatest(${partners.lastLinkCode}, ${top}) + 1` })
    .where(and(eq(partners.tenantId, tenantId), eq(partners.id, id)))
    .returning({ code: partners.lastLinkCode });
  if (row === undefined) throw partnerMissing(id);
  return row.code;
}

export type NewLink = Pick<LinkRow, 'name' | 'kind'> & Partial<Pick<LinkRow, 'target' | 'offer' | 'goalPrompt' | 'params'>>;

/** Writes a new link of any kind in `tx`: the lock of the partner, the cap, the next code and the token of `referrals`. */
export async function insertLink(tx: Db, deps: { referrals: LinkService; capOf: (partner: PartnerRow) => number }, partner: PartnerRow, link: NewLink, actor: Actor): Promise<LinkRow> {
  await takeLinkRoom(tx, partner, deps.capOf);
  const id = randomUUID();
  const code = await nextCode(tx, partner);
  const referral = await deps.referrals.createPartnerLink(partner.tenantId, { ownerId: partner.ownerId, partnerLinkId: id }, { tx });
  const [made] = await tx
    .insert(links)
    .values({ params: [...DEFAULT_LINK_PARAMS], ...link, id, tenantId: partner.tenantId, partnerId: partner.id, code, token: referral.token, createdBy: actor.userId })
    .returning();
  return made as LinkRow;
}

export class PartnerLinkService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: PartnerLinkDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The most live links of a partner. */
  cap(partner: PartnerRow): number {
    return partner.maxLinks ?? LINKS_MAX;
  }

  /** The links of a partner by code; deleted links only when asked. */
  rows(partnerId: string, opts: { deleted?: boolean } = {}): Promise<LinkRow[]> {
    return this.db
      .select()
      .from(links)
      .where(and(eq(links.partnerId, partnerId), opts.deleted === true ? undefined : isNull(links.archivedAt)))
      .orderBy(asc(links.code));
  }

  /** One link of a partner, deleted or not, or 404. */
  async get(partner: PartnerRow, id: string, tx: Db = this.db): Promise<LinkRow> {
    const [row] = await tx
      .select()
      .from(links)
      .where(and(eq(links.partnerId, partner.id), eq(links.id, id)))
      .limit(1);
    if (row === undefined) throw partnerError(404, 'partners.link.unknown', 'No such link.', { link: id });
    return row;
  }

  /** The link and its live partner of a link of kind `partner` of `referrals`, or null. */
  async ofReferralLink(partnerLinkId: string): Promise<{ link: LinkRow; partner: PartnerRow } | null> {
    const [row] = await this.db
      .select({ link: links, partner: partners })
      .from(links)
      .innerJoin(partners, eq(partners.id, links.partnerId))
      .where(eq(links.id, partnerLinkId))
      .limit(1);
    return row === undefined || row.partner.status === 'removed' ? null : row;
  }

  /** The checked fields of a write, from the input over the row before it. */
  private async checked(partner: PartnerRow, input: LinkPatch, before?: LinkRow) {
    const target = input.target === undefined ? (before?.target ?? null) : await checkTarget(this.db, partner.tenantId, this.deps.targets, input.target);
    const offer = checkOffer(partner, this.deps.offers, input.offer === undefined ? (before?.offer ?? null) : input.offer, target);
    return {
      name: checkLinkName(input.name ?? before?.name ?? ''),
      target,
      offer,
      goalPrompt: input.goalPrompt === undefined ? (before?.goalPrompt ?? null) : checkGateCounter(this.deps.counters, checkGoalPrompt(input.goalPrompt)),
      params: input.params === undefined ? (before?.params ?? [...DEFAULT_LINK_PARAMS]) : checkParams(input.params),
    };
  }

  /** A new link of the app with the next code of the partner, inside the link cap. */
  async create(partner: PartnerRow, input: LinkInput, actor: Actor): Promise<LinkRow> {
    const kind = input.kind ?? 'direct';
    if (!MADE_KINDS.includes(kind)) throw partnerError(400, 'partners.link.kind', `A ${kind} link needs its part of the partner program.`, { kind });
    const fields = await this.checked(partner, input);
    return this.db.transaction(async (tx) => {
      const out = await insertLink(tx, { referrals: this.deps.referrals, capOf: (p) => this.cap(p) }, partner, { kind, ...fields }, actor);
      await this.assignDomain(tx, partner, out.id, input.domain);
      await this.audit(tx, actor, 'partners.link.create', out, null, snapshot(out));
      return out;
    });
  }

  /** Writes the domain of a link in the transaction of the link write. An absent choice changes nothing. */
  private async assignDomain(tx: Db, partner: PartnerRow, linkId: string, choice: string | null | undefined): Promise<void> {
    if (choice === undefined) return;
    const domains = this.deps.domains?.();
    if (domains === undefined) {
      if (choice !== null && choice !== 'auto') throw partnerError(400, 'partners.domain.unusable', 'Link domains are off for this program.', { domainId: choice });
      return;
    }
    await domains.assign(partner, linkId, choice === 'auto' ? undefined : choice, { tx });
  }

  /** Changes the fields of a link. Its kind and its code never change. */
  async update(partner: PartnerRow, id: string, patch: LinkPatch, actor: Actor): Promise<LinkRow> {
    const before = await this.get(partner, id);
    const fields = await this.checked(partner, patch, before);
    return this.write(before, { ...fields, updatedAt: this.now() }, actor, 'partners.link.update', undefined, (tx) => this.assignDomain(tx, partner, before.id, patch.domain));
  }

  /** Deletes a link softly: its address keeps attributing, and it leaves the list and the cap. */
  async archive(partner: PartnerRow, id: string, actor: Actor): Promise<LinkRow> {
    const before = await this.get(partner, id);
    if (before.archivedAt !== null) return before;
    return this.write(before, { archivedAt: this.now(), updatedAt: this.now() }, actor, 'partners.link.archive');
  }

  /** Brings a deleted link back, inside the cap. */
  async restore(partner: PartnerRow, id: string, actor: Actor): Promise<LinkRow> {
    const before = await this.get(partner, id);
    if (before.archivedAt === null) return before;
    return this.write(before, { archivedAt: null, updatedAt: this.now() }, actor, 'partners.link.restore', partner);
  }

  private write(before: LinkRow, set: Partial<LinkRow>, actor: Actor, action: string, capOf?: PartnerRow, also?: (tx: Db) => Promise<void>): Promise<LinkRow> {
    return this.db.transaction(async (tx) => {
      if (capOf !== undefined) await takeLinkRoom(tx, capOf, (p) => this.cap(p));
      const [after] = await tx.update(links).set(set).where(eq(links.id, before.id)).returning();
      const out = after as LinkRow;
      await also?.(tx);
      await this.audit(tx, actor, action, out, snapshot(before), snapshot(out));
      return out;
    });
  }

  /** True when a fact or a claim names the link. */
  async hasHistory(link: LinkRow, tx: Db = this.db): Promise<boolean> {
    const [fact] = await tx.select({ id: facts.id }).from(facts).where(eq(facts.linkId, link.id)).limit(1);
    if (fact !== undefined) return true;
    const [claim] = await tx
      .select({ id: claims.id })
      .from(claims)
      .where(and(isNotNull(claims.partnerLinkId), eq(claims.partnerLinkId, link.id)))
      .limit(1);
    return claim !== undefined;
  }

  /** Deletes a link and every row of it for good, by the rules of `purgeLink`. */
  async purge(partner: PartnerRow, id: string, actor: Actor): Promise<void> {
    await this.db.transaction(async (tx) => {
      const link = await this.get(partner, id, tx);
      await purgeLink(tx, { referrals: this.deps.referrals, hasHistory: (l, db) => this.hasHistory(l, db) }, link);
      await this.audit(tx, actor, 'partners.link.purge', link, snapshot(link), null);
    });
  }

  private async audit(tx: Db, actor: Actor, action: string, link: LinkRow, before: Record<string, unknown> | null, after: Record<string, unknown> | null): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.link', entityId: link.id, before, after, tenantId: link.tenantId }, { tx });
  }
}
