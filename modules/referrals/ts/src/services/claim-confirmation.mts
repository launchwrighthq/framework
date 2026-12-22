// The confirm of a pending claim of a user link by its qualifier: for every claim in the sweep, and
// for the claims above a payer in the transaction of the payment.
import { asTenant, type Db } from '@launchwrighthq/db';
import { type Clock, type EventBus, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, gt, gte, isNull, or } from 'drizzle-orm';
import { type ClaimPayload, referralConfirmed } from '../events.mts';
import { type ClaimRow, claims } from '../schema.mts';
import type { Qualifier } from './qualifiers.mts';
import type { NamedRegistry } from './registry.mts';

export interface ConfirmationDeps {
  qualifiers: NamedRegistry<Qualifier>;
  /** The qualifier of the claims of user links. */
  qualifier: string;
  /** The claim window in days. It counts from the sign-up, or from the last release of a held claim. */
  claimWindow: number;
  events?: EventBus;
  clock?: Clock;
}

/** The claims that one page of the sweep reads. */
const SWEEP_PAGE = 500;
const DAY_MS = 86_400_000;

/** The fields that every claim event carries. */
export const payloadOf = (c: ClaimRow): ClaimPayload => ({ claimId: c.id, tenantId: c.tenantId, inviterId: c.inviterId, inviteeId: c.inviteeId, partnerLinkId: c.partnerLinkId });

export class ClaimConfirmation {
  constructor(
    protected readonly db: Db,
    protected readonly deps: ConfirmationDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * Asks the qualifier about each pending claim of a user link that is inside the claim window,
   * page by page, and confirms each one that qualifies. Gives the count.
   */
  async sweep(): Promise<number> {
    const now = this.now();
    const since = this.windowStart(now);
    let after: { at: Date; id: string } | undefined;
    let confirmed = 0;
    for (;;) {
      const page = await this.db
        .select()
        .from(claims)
        .where(
          and(
            eq(claims.state, 'pending'),
            isNull(claims.partnerLinkId),
            or(gte(claims.claimedAt, since), gte(claims.releasedAt, since)),
            after === undefined ? undefined : or(gt(claims.claimedAt, after.at), and(eq(claims.claimedAt, after.at), gt(claims.id, after.id))),
          ),
        )
        .orderBy(asc(claims.claimedAt), asc(claims.id))
        .limit(SWEEP_PAGE);
      for (const claim of page) {
        if (!(await this.qualifies(this.db, claim, now))) continue;
        if (await this.db.transaction((tx) => this.confirmIfPending(tx, claim))) confirmed += 1;
      }
      const last = page.at(-1);
      if (page.length < SWEEP_PAGE || last === undefined) return confirmed;
      after = { at: last.claimedAt, id: last.id };
    }
  }

  /**
   * Confirms the pending claims above a payer, nearest first, in the transaction of the payment. It
   * stops at the first one that does not qualify, because nobody above that claim earns. Gives
   * false when it stopped.
   */
  async confirmAll(pending: readonly ClaimRow[], { tx }: { tx: Db }): Promise<boolean> {
    const now = this.now();
    const since = this.windowStart(now);
    for (const claim of pending) {
      const open = claim.partnerLinkId === null && (claim.claimedAt >= since || (claim.releasedAt !== null && claim.releasedAt >= since));
      if (!open || !(await this.qualifies(tx, claim, now))) return false;
      await this.confirmIfPending(tx, claim);
    }
    return true;
  }

  private windowStart(now: Date): Date {
    return new Date(now.getTime() - this.deps.claimWindow * DAY_MS);
  }

  private qualifies(db: Db, claim: ClaimRow, now: Date): Promise<boolean> {
    const qualifier = this.deps.qualifiers.get(this.deps.qualifier);
    return asTenant(claim.tenantId, () => qualifier.qualifies({ db, tenantId: claim.tenantId, claim, now }));
  }

  /** Confirms a claim, unless another transaction moved it since the read. */
  private async confirmIfPending(tx: Db, claim: ClaimRow): Promise<boolean> {
    const [moved] = await tx
      .update(claims)
      .set({ state: 'confirmed', settledAt: this.now() })
      .where(and(eq(claims.tenantId, claim.tenantId), eq(claims.id, claim.id), eq(claims.state, 'pending')))
      .returning();
    if (moved === undefined) return false;
    await this.deps.events?.emit(referralConfirmed, payloadOf(moved), { tx });
    return true;
  }
}
