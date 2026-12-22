// The offers of links: a user who joins through a link with an offer gets it once, in the
// transaction of the claim. The offer that the user took is stored on the referral claim, so
// `referrals` can answer it and a second run gives nothing. The caps of the partner hold: a house
// partner or a partner with the offers switch off gives no offer, and the lifetime cap, the cap per
// 24 hours and the limit of the link count the claims that took an offer. A landing link gives its
// offer only through a landing hold that the user claimed and that has not ended. One hold gives one
// user the offer.
import { asTenant, type Db, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, count, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { type LandingHoldRow, links, partners } from '../schema.mts';
import type { Attribution } from './facts.mts';
import { LandingEventService } from './landing-events.mts';
import { LandingHoldService } from './landing-page-offer.mts';
import type { OfferKind } from './registries.mts';

/** The offer that a user took, as the referral claim stores it. */
export interface TakenOffer {
  kind: string;
  label: string;
  fields: Record<string, unknown>;
  linkId: string;
  /** The time of the grant, as an ISO string. The cap per 24 hours counts by it. */
  takenAt: string;
}

/** The offers that the links of a partner gave: ever, and in the 24 hours before now. */
export interface OffersGiven {
  lifetime: number;
  lastDay: number;
}

const DAY_MS = 86_400_000;

export interface OfferDeps {
  offers: NamedRegistry<OfferKind>;
  /** The landing holds. Absent: a hold service on the same database and clock. */
  holds?: () => LandingHoldService;
  clock?: Clock;
}

/** The options of a grant: the transaction, and the visitor whose cookie signed the user up. */
export interface TakeOptions extends WriteOptions {
  visitorId?: string | null;
}

export class OfferService {
  private ownHolds: LandingHoldService | undefined;

  constructor(
    protected readonly db: Db,
    protected readonly deps: OfferDeps,
  ) {}

  private now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  private holds(): LandingHoldService {
    if (this.deps.holds !== undefined) return this.deps.holds();
    this.ownHolds ??= new LandingHoldService(this.db, { events: new LandingEventService(this.db), clock: this.deps.clock ?? systemClock });
    return this.ownHolds;
  }

  /**
   * Gives the offer of the link of `found` to the user through the claim method of its kind.
   * Gives null when the link has no offer, the kind is no longer registered, a cap of the partner
   * or the limit of the link refuses it, or the claim took an offer before. A landing link gives
   * the offer of the claimed hold of the user or of `opts.visitorId`, else of the hold that this
   * visitor carried from a door of the page, and null without one. The lock on the partner row
   * makes each cap count once across replicas.
   */
  async take(tenantId: string, userId: string, found: Attribution, opts: TakeOptions = {}): Promise<TakenOffer | null> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.take(tenantId, userId, found, { ...opts, tx }));
    const tx = opts.tx;
    const [row] = await tx.select({ kind: links.kind, offer: links.offer, target: links.target, partnerId: links.partnerId }).from(links).where(eq(links.id, found.linkId));
    const landing = row?.kind === 'landing';
    const hold = landing ? await this.holdOf(tx, tenantId, userId, found.linkId, opts.visitorId ?? null) : null;
    if (landing && hold === null) return null;
    const offer = hold?.offer ?? row?.offer ?? null;
    const kind = offer === null ? undefined : this.deps.offers.find(offer.kind);
    if (row === undefined || offer === null || kind === undefined) return null;
    if (!(await this.open(tx, row.partnerId, found.linkId, offer.limit))) return null;
    if (hold !== null && !(await this.holds().bindUser(hold.id, userId, tx))) return null;
    const taken: TakenOffer = { kind: kind.name, label: kind.label, fields: offer.fields, linkId: found.linkId, takenAt: this.now().toISOString() };
    const [stored] = await tx
      .update(claims)
      .set({ offer: { ...taken } })
      .where(and(eq(claims.id, found.claimId), isNull(claims.offer)))
      .returning({ id: claims.id });
    if (stored === undefined) return null;
    const claim = { tx, tenantId, partnerId: found.partnerId, linkId: found.linkId, userId, claimId: found.claimId, fields: offer.fields, target: row.target ?? null };
    await asTenant(tenantId, () => kind.claim(claim));
    return taken;
  }

  /** The claimed hold of the user on a landing link: its own one, else the one that its visitor carried from a door. */
  private async holdOf(tx: Db, tenantId: string, userId: string, linkId: string, visitorId: string | null): Promise<LandingHoldRow | null> {
    const own = await this.holds().claimedBy(userId, { linkId, visitorId, tx });
    return own ?? (visitorId === null ? null : this.holds().carriedBy(tenantId, visitorId, linkId, tx));
  }

  /**
   * Locks the partner row, then tells whether the partner may give one more offer through the
   * link: not a house partner, the switch on, and room under the lifetime cap, the cap per 24
   * hours and the limit of the link.
   */
  private async open(tx: Db, partnerId: string, linkId: string, limit: number | null): Promise<boolean> {
    const [p] = await tx
      .select({ house: partners.house, on: partners.offersEnabled, max: partners.offersMax, perDay: partners.offersPerDay })
      .from(partners)
      .where(eq(partners.id, partnerId))
      .for('update');
    if (p === undefined || p.house || !p.on) return false;
    if (limit !== null && (await this.takenBy(tx, linkId)) >= limit) return false;
    if (p.max === null && p.perDay === null) return true;
    const used = await this.given(partnerId, { tx });
    return (p.max === null || used.lifetime < p.max) && (p.perDay === null || used.lastDay < p.perDay);
  }

  /** The offers that the links of a partner gave, ever and in the 24 hours before now. */
  async given(partnerId: string, opts: WriteOptions = {}): Promise<OffersGiven> {
    const since = new Date(this.now().getTime() - DAY_MS).toISOString();
    const at = sql`coalesce((${claims.offer}->>'takenAt')::timestamptz, ${claims.claimedAt})`;
    const [row] = await (opts.tx ?? this.db)
      .select({ lifetime: count(), lastDay: sql<number>`(count(*) filter (where ${at} > ${since}::timestamptz))::int` })
      .from(claims)
      .innerJoin(links, eq(links.id, claims.partnerLinkId))
      .where(and(eq(links.partnerId, partnerId), isNotNull(claims.offer)));
    return { lifetime: row?.lifetime ?? 0, lastDay: row?.lastDay ?? 0 };
  }

  /** The users who took the offer of each link, by link id. A link that no user took it through is absent. */
  async taken(linkIds: readonly string[]): Promise<Map<string, number>> {
    if (linkIds.length === 0) return new Map();
    const rows = await this.db
      .select({ linkId: claims.partnerLinkId, n: count() })
      .from(claims)
      .where(and(inArray(claims.partnerLinkId, [...linkIds]), isNotNull(claims.offer)))
      .groupBy(claims.partnerLinkId);
    return new Map(rows.flatMap((r) => (r.linkId === null ? [] : [[r.linkId, r.n] as const])));
  }

  private async takenBy(tx: Db, linkId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(claims)
      .where(and(eq(claims.partnerLinkId, linkId), isNotNull(claims.offer)));
    return row?.n ?? 0;
  }
}
