// Capture: a referral of an arrival goes into `auth.visitors.referral` of the visitor, first touch
// wins. The claim at sign-up reads it from there.
import { visitors } from '@launchwrighthq/auth/schema';
import { asTenant, type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, eq, isNull } from 'drizzle-orm';
import type { Arrival, ArrivalReferral, CaptureAdapter, HeldReferral } from './adapters.mts';
import type { LinkRow, LinkService } from './links.mts';
import type { Named, NamedRegistry } from './registry.mts';

/** What a capture did. `captured`: this arrival is the first touch. */
export type CaptureOutcome = 'captured' | 'none' | 'unknown_link' | 'taken';

/** One arrival with a known link, after the capture decided. */
export interface ArrivalContext {
  tenantId: string;
  visitorId: string;
  link: LinkRow;
  referral: HeldReferral;
  /** `captured` or `taken`: a hook sees every arrival of a known link, also a later touch. */
  outcome: 'captured' | 'taken';
}

/** Work that runs on each arrival with a known link, such as the click count of a partner link. It runs as the tenant of the arrival. */
export interface CaptureHook extends Named {
  arrived(ctx: ArrivalContext): Promise<void>;
}

export class CaptureService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { adapters: NamedRegistry<CaptureAdapter>; links: LinkService; hooks?: NamedRegistry<CaptureHook>; clock?: Clock },
  ) {}

  /** The referral of an arrival through its adapter, or null. An arrival of an unknown or turned-off adapter carries none. */
  parse(arrival: Arrival): ArrivalReferral | null {
    return this.deps.adapters.find(arrival.kind)?.parse(arrival) ?? null;
  }

  /**
   * Holds the referral of `arrival` on visitor `visitorId`, when the visitor holds none and has no
   * user yet. One UPDATE with `referral IS NULL` decides, so of two racing arrivals one wins. A
   * token of no link holds nothing, so it cannot take the place of a later good one. Each capture
   * hook then runs for the arrival, first touch or not.
   */
  async capture(tenantId: string, visitorId: string, arrival: Arrival, opts: WriteOptions = {}): Promise<CaptureOutcome> {
    if (opts.tx) return withTx(this, opts.tx).capture(tenantId, visitorId, arrival);
    const found = this.parse(arrival);
    if (found === null) return 'none';
    const link = await this.deps.links.resolve(tenantId, found.token);
    if (link === undefined) return 'unknown_link';
    const held: HeldReferral = { ...found, via: arrival.kind, at: (this.deps.clock ?? systemClock).date().toISOString(), linkKind: link.kind };
    const done = await this.db
      .update(visitors)
      .set({ referral: held as unknown as Record<string, unknown> })
      .where(and(eq(visitors.tenantId, tenantId), eq(visitors.id, visitorId), isNull(visitors.referral), isNull(visitors.userId)))
      .returning({ id: visitors.id });
    const outcome = done.length > 0 ? 'captured' : 'taken';
    for (const hook of this.deps.hooks?.list() ?? []) await asTenant(tenantId, () => hook.arrived({ tenantId, visitorId, link, referral: held, outcome }));
    return outcome;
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
