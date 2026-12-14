// The offers of links: a user who joins through a link with an offer gets it once, in the
// transaction of the claim. The offer that the user took is stored on the referral claim, so
// `referrals` can answer it and a second run gives nothing. A house partner gives no offer, and
// the limit of a link counts the claims that took its offer.
import type { Db, WriteOptions } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, count, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { links, partners } from '../schema.mts';
import type { Attribution } from './facts.mts';
import type { OfferKind } from './registries.mts';

/** The offer that a user took, as the referral claim stores it. */
export interface TakenOffer {
  kind: string;
  label: string;
  fields: Record<string, unknown>;
  linkId: string;
}

export interface OfferDeps {
  offers: NamedRegistry<OfferKind>;
}

export class OfferService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: OfferDeps,
  ) {}

  /**
   * Gives the offer of the link of `found` to the user through the claim method of its kind.
   * Gives null when the link has no offer, the partner is a house partner, the kind is no longer
   * registered, the link reached its limit, or the claim took an offer before. The lock on the
   * link row makes the limit count once across replicas.
   */
  async take(tenantId: string, userId: string, found: Attribution, opts: WriteOptions = {}): Promise<TakenOffer | null> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.take(tenantId, userId, found, { tx }));
    const tx = opts.tx;
    const [row] = await tx
      .select({ offer: links.offer, target: links.target, house: partners.house })
      .from(links)
      .innerJoin(partners, eq(partners.id, links.partnerId))
      .where(eq(links.id, found.linkId))
      .for('update', { of: links });
    const offer = row?.offer ?? null;
    const kind = offer === null ? undefined : this.deps.offers.find(offer.kind);
    if (row === undefined || offer === null || kind === undefined || row.house) return null;
    if (offer.limit !== null && (await this.takenBy(tx, found.linkId)) >= offer.limit) return null;
    const taken: TakenOffer = { kind: kind.name, label: kind.label, fields: offer.fields, linkId: found.linkId };
    const [stored] = await tx
      .update(claims)
      .set({ offer: { ...taken } })
      .where(and(eq(claims.id, found.claimId), isNull(claims.offer)))
      .returning({ id: claims.id });
    if (stored === undefined) return null;
    await kind.claim({ tx, tenantId, partnerId: found.partnerId, linkId: found.linkId, userId, claimId: found.claimId, fields: offer.fields, target: row.target ?? null });
    return taken;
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
