// Capture: a referral of an arrival goes into `auth.visitors.referral` of the visitor, first touch
// wins. The claim at sign-up reads it from there.
import { visitors } from '@launchwrighthq/auth/schema';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, eq, isNull } from 'drizzle-orm';
import type { Arrival, ArrivalReferral, CaptureAdapter, HeldReferral } from './adapters.mts';
import type { LinkService } from './links.mts';
import type { NamedRegistry } from './registry.mts';

/** What a capture did. `captured`: this arrival is the first touch. */
export type CaptureOutcome = 'captured' | 'none' | 'unknown_link' | 'taken';

export class CaptureService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { adapters: NamedRegistry<CaptureAdapter>; links: LinkService; clock?: Clock },
  ) {}

  /** The referral of an arrival through its adapter, or null. An arrival of an unknown or turned-off adapter carries none. */
  parse(arrival: Arrival): ArrivalReferral | null {
    return this.deps.adapters.find(arrival.kind)?.parse(arrival) ?? null;
  }

  /**
   * Holds the referral of `arrival` on visitor `visitorId`, when the visitor holds none and has no
   * user yet. One UPDATE with `referral IS NULL` decides, so of two racing arrivals one wins. A
   * token of no link holds nothing, so it cannot take the place of a later good one.
   */
  async capture(tenantId: string, visitorId: string, arrival: Arrival, opts: WriteOptions = {}): Promise<CaptureOutcome> {
    if (opts.tx) return withTx(this, opts.tx).capture(tenantId, visitorId, arrival);
    const found = this.parse(arrival);
    if (found === null) return 'none';
    if ((await this.deps.links.resolve(tenantId, found.token)) === undefined) return 'unknown_link';
    const held: HeldReferral = { ...found, via: arrival.kind, at: (this.deps.clock ?? systemClock).date().toISOString() };
    const done = await this.db
      .update(visitors)
      .set({ referral: held as unknown as Record<string, unknown> })
      .where(and(eq(visitors.tenantId, tenantId), eq(visitors.id, visitorId), isNull(visitors.referral), isNull(visitors.userId)))
      .returning({ id: visitors.id });
    return done.length > 0 ? 'captured' : 'taken';
  }

  /** The referral that visitor `visitorId` holds, or null. */
  async held(tenantId: string, visitorId: string): Promise<HeldReferral | null> {
    const [row] = await this.db
      .select({ referral: visitors.referral })
      .from(visitors)
      .where(and(eq(visitors.tenantId, tenantId), eq(visitors.id, visitorId)))
      .limit(1);
    return (row?.referral ?? null) as HeldReferral | null;
  }
}
