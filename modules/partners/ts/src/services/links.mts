// The tracking links of a partner. Each link holds a link of kind `partner` of `referrals`, made in
// the same transaction, so a claim through its token names the link. A link is deleted softly and
// restored; a link that nobody opened and nobody joined through can also be purged.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import type { LinkService, NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, asc, count, eq, isNotNull, isNull, max } from 'drizzle-orm';
import { facts, type LinkGoalPrompt, type LinkOffer, type LinkParam, type LinkRow, type LinkTarget, links, type PartnerRow, partners, tagRows, type TrackingLinkKind } from '../schema.mts';
import { partnerError } from './errors.mts';
import { checkGateCounter } from './counters.mts';
import { checkGoalPrompt, checkLinkName, checkOffer, checkOpensTelegram, checkParams, checkTarget, DEFAULT_LINK_PARAMS, lockPartner } from './links-rules.mts';
import type { DomainLinks } from './domains-links.mts';
import type { ContentTarget, OfferKind, UsageCounter } from './registries.mts';

/** The most live links of a partner whose `max_links` is null. */
export const LINKS_MAX = 100;

export interface LinkInput {
  name: string;
  kind?: TrackingLinkKind;
  target?: LinkTarget | null;
  opensTelegram?: boolean;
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

/** The kinds that this release makes. A bot link comes with custom bots. */
const MADE_KINDS: readonly TrackingLinkKind[] = ['direct', 'landing'];

const snapshot = (l: LinkRow): Record<string, unknown> => ({ code: l.code, name: l.name, kind: l.kind, target: l.target, offer: l.offer, params: l.params, archived: l.archivedAt !== null });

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

  private async live(tx: Db, partnerId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(links)
      .where(and(eq(links.partnerId, partnerId), isNull(links.archivedAt)));
    return row?.n ?? 0;
  }

  private async refuseOverCap(tx: Db, partner: PartnerRow): Promise<void> {
    const cap = this.cap(partner);
    if ((await this.live(tx, partner.id)) >= cap) throw partnerError(409, 'partners.link.cap', `A partner has ${cap} links at most.`, { max: cap });
  }

  /** The checked fields of a write, from the input over the row before it. */
  private async checked(partner: PartnerRow, input: LinkPatch, before?: LinkRow) {
    const target = input.target === undefined ? (before?.target ?? null) : await checkTarget(this.db, partner.tenantId, this.deps.targets, input.target);
    const offer = checkOffer(partner, this.deps.offers, input.offer === undefined ? (before?.offer ?? null) : input.offer, target);
    return {
      name: checkLinkName(input.name ?? before?.name ?? ''),
      target,
      offer,
      opensTelegram: checkOpensTelegram({ opens: input.opensTelegram ?? before?.opensTelegram ?? false, target }),
      goalPrompt: input.goalPrompt === undefined ? (before?.goalPrompt ?? null) : checkGateCounter(this.deps.counters, checkGoalPrompt(input.goalPrompt)),
      params: input.params === undefined ? (before?.params ?? [...DEFAULT_LINK_PARAMS]) : checkParams(input.params),
    };
  }

  /** A new link with the next code: the highest code of the partner, deleted links too, plus one. */
  async create(partner: PartnerRow, input: LinkInput, actor: Actor): Promise<LinkRow> {
    const kind = input.kind ?? 'direct';
    if (!MADE_KINDS.includes(kind)) throw partnerError(400, 'partners.link.kind', `A ${kind} link needs its part of the partner program.`, { kind });
    const fields = await this.checked(partner, input);
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      await this.refuseOverCap(tx, partner);
      const [top] = await tx
        .select({ n: max(links.code) })
        .from(links)
        .where(eq(links.partnerId, partner.id));
      const id = randomUUID();
      const referral = await this.deps.referrals.createPartnerLink(partner.tenantId, { ownerId: partner.ownerId, partnerLinkId: id }, { tx });
      const [made] = await tx
        .insert(links)
        .values({ id, tenantId: partner.tenantId, partnerId: partner.id, code: (top?.n ?? 0) + 1, kind, token: referral.token, createdBy: actor.userId, ...fields })
        .returning();
      const out = made as LinkRow;
      await this.assignDomain(tx, partner, id, input.domain);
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
      if (capOf !== undefined) {
        await lockPartner(tx, capOf.id);
        await this.refuseOverCap(tx, capOf);
      }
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

  /** Deletes a link, its token and its tags for good. A link with a fact or a claim gives 409 `partners.link.history`. */
  async purge(partner: PartnerRow, id: string, actor: Actor): Promise<void> {
    await this.db.transaction(async (tx) => {
      const link = await this.get(partner, id, tx);
      if (await this.hasHistory(link, tx)) throw partnerError(409, 'partners.link.history', 'Somebody used this link: delete it instead.', { link: id });
      await this.deps.referrals.removePartnerLink(partner.tenantId, link.id, { tx });
      await tx.delete(tagRows).where(and(eq(tagRows.kind, 'links'), eq(tagRows.rowId, link.id)));
      await tx.delete(links).where(eq(links.id, link.id));
      await this.audit(tx, actor, 'partners.link.purge', link, snapshot(link), null);
    });
  }

  private async audit(tx: Db, actor: Actor, action: string, link: LinkRow, before: Record<string, unknown> | null, after: Record<string, unknown> | null): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.link', entityId: link.id, before, after, tenantId: link.tenantId }, { tx });
  }
}
