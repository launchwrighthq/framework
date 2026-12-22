// The offer of a landing page: a visitor holds it when the offer sheet rises, with a deadline of
// the hours of the placement, and claims it once. A hold of one placement and visitor is one row, so
// a second hold or a second claim on any replica gives the same answer and writes nothing. The doors
// of the page carry the hold, so a sign-up in Telegram or on another host still finds it.
import { visitors } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { and, between, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { type LandingHoldRow, landingHolds, type LandingPlacementRow, type LinkOffer } from '../schema.mts';
import { partnerError } from './errors.mts';
import type { LandingEventService } from './landing-events.mts';
import { holdIdRange, signHold, verifyHold } from './landing-page-token.mts';

const HOUR_MS = 3_600_000;
const UUID = z.uuid();

/** The facts of a new hold: the variant that the visitor sees and the offer of the link. */
export interface HoldInput {
  placement: LandingPlacementRow;
  landingId: string;
  variant: string;
  visitor: string;
  offer: LinkOffer;
}

export class LandingHoldService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { events: LandingEventService; clock?: Clock },
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The hold of a visitor on a placement, or null. */
  async of(placementId: string, visitor: string): Promise<LandingHoldRow | null> {
    const [row] = await this.db
      .select()
      .from(landingHolds)
      .where(and(eq(landingHolds.placementId, placementId), eq(landingHolds.visitorId, visitor)))
      .limit(1);
    return row ?? null;
  }

  /** Holds the offer for the visitor: the first call writes the hold and its deadline, a later call gives it back. */
  async hold(input: HoldInput): Promise<LandingHoldRow> {
    const now = this.now();
    const hours = input.placement.offerHours;
    await this.db
      .insert(landingHolds)
      .values({
        tenantId: input.placement.tenantId,
        placementId: input.placement.id,
        landingId: input.landingId,
        variant: input.variant,
        linkId: input.placement.linkId,
        visitorId: input.visitor,
        offer: input.offer,
        heldAt: now,
        endsAt: hours === null ? null : new Date(now.getTime() + hours * HOUR_MS),
      })
      .onConflictDoNothing({ target: [landingHolds.placementId, landingHolds.visitorId] });
    const row = await this.of(input.placement.id, input.visitor);
    if (row === null) throw partnerError(500, 'partners.landing_offer.hold', 'The hold was not written.', { placement: input.placement.id });
    return row;
  }

  /**
   * Claims a hold of the visitor. `userId` is the signed-in user, else null. An expired hold gives
   * 410 `partners.landing_offer.expired`; a hold of another visitor 404. The first claim writes the
   * step `offer_claimed`.
   */
  async claim(tenantId: string, holdId: string, visitor: string, userId: string | null): Promise<LandingHoldRow> {
    const [row] = UUID.safeParse(holdId).success ? await this.db.select().from(landingHolds).where(eq(landingHolds.id, holdId)).limit(1) : [];
    if (row === undefined || row.tenantId !== tenantId || row.visitorId !== visitor) throw partnerError(404, 'partners.landing_offer.unknown', 'No such offer.', { hold: holdId });
    if (row.claimedAt !== null) return row;
    const now = this.now();
    if (row.endsAt !== null && row.endsAt.getTime() <= now.getTime()) throw partnerError(410, 'partners.landing_offer.expired', 'The offer ended.', { hold: holdId });
    return this.db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(landingHolds)
        .set({ claimedAt: now, userId })
        .where(and(eq(landingHolds.id, row.id), isNull(landingHolds.claimedAt)))
        .returning();
      if (claimed === undefined) return (await tx.select().from(landingHolds).where(eq(landingHolds.id, row.id)))[0] as LandingHoldRow;
      await this.deps.events.record({ tenantId, placementId: row.placementId, landingId: row.landingId, variant: row.variant, linkId: row.linkId, visitor, kind: 'offer_claimed' }, tx);
      return claimed;
    });
  }

  /**
   * The newest claimed hold of a user that has not ended, or null. A hold counts when the user
   * claimed it signed in, or when `visitorId` claimed it as a guest before the sign-up. `linkId`
   * keeps the holds of one link. The grant of a landing offer at the sign-up reads it.
   */
  async claimedBy(userId: string, opts: { linkId?: string; visitorId?: string | null; tx?: Db } = {}): Promise<LandingHoldRow | null> {
    const who = opts.visitorId == null ? eq(landingHolds.userId, userId) : or(eq(landingHolds.userId, userId), and(eq(landingHolds.visitorId, opts.visitorId), isNull(landingHolds.userId)));
    const rows = await (opts.tx ?? this.db)
      .select()
      .from(landingHolds)
      .where(and(who, isNotNull(landingHolds.claimedAt), opts.linkId === undefined ? undefined : eq(landingHolds.linkId, opts.linkId)));
    const now = this.now().getTime();
    const live = rows.filter((r) => r.endsAt === null || r.endsAt.getTime() > now).sort((a, b) => (b.claimedAt?.getTime() ?? 0) - (a.claimedAt?.getTime() ?? 0));
    return live[0] ?? null;
  }

  /**
   * The hold of link `linkId` that the referral of a visitor carried from a door, or null. It counts
   * when a guest claimed it, it has not ended and no user has it. A value that nobody signed gives null.
   */
  async carriedBy(visitorId: string, linkId: string, tx: Db = this.db): Promise<LandingHoldRow | null> {
    const [visitor] = await tx.select({ tenantId: visitors.tenantId, referral: visitors.referral }).from(visitors).where(eq(visitors.id, visitorId)).limit(1);
    const value = UUID.safeParse(visitor?.referral?.holdId);
    if (visitor === undefined || !value.success) return null;
    const rows = await tx
      .select()
      .from(landingHolds)
      .where(and(between(landingHolds.id, ...holdIdRange(value.data)), eq(landingHolds.tenantId, visitor.tenantId), eq(landingHolds.linkId, linkId), isNotNull(landingHolds.claimedAt), isNull(landingHolds.userId)));
    const now = this.now().getTime();
    return rows.find((r) => verifyHold(value.data, r) && (r.endsAt === null || r.endsAt.getTime() > now)) ?? null;
  }

  /** Names the user on a hold. Gives false when another user has it: of two sign-ups with one hold, one gets it. */
  async bindUser(holdId: string, userId: string, tx: Db = this.db): Promise<boolean> {
    const bound = await tx
      .update(landingHolds)
      .set({ userId })
      .where(and(eq(landingHolds.id, holdId), or(isNull(landingHolds.userId), eq(landingHolds.userId, userId))))
      .returning({ id: landingHolds.id });
    return bound.length > 0;
  }
}

/** The facts of a hold that a page shows. */
export interface HoldView {
  id: string;
  endsAt: string | null;
  claimed: boolean;
  /** What a door carries for the hold: the query key `hold`, or the group `h_` of a start payload. */
  door: string;
}

export const holdView = (h: LandingHoldRow): HoldView => ({ id: h.id, endsAt: h.endsAt?.toISOString() ?? null, claimed: h.claimedAt !== null, door: signHold(h) });

