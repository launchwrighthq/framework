// The claims of two accounts that become one: the friends, the claim that brought the person, and a
// claim between the two accounts. It runs in the transaction of the merge step.
import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { type Clock, type EventBus, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { referralRejected } from '../events.mts';
import { type ClaimRow, type ClaimState, claims } from '../schema.mts';
import { payloadOf } from './claims.mts';
import type { RewardService } from './rewards.mts';

/** The reason of a claim that a merge rejects. */
export const MERGED_REASON = 'merged';

/** The two accounts of a merge: `from` closes and `into` stays. */
export interface AccountPair {
  tenantId: string;
  from: string;
  into: string;
}

export class AccountClaims {
  constructor(protected readonly deps: { rewards: Pick<RewardService, 'cancelThroughClaim'>; events?: EventBus; clock?: Clock }) {}

  /**
   * Moves the claims of `from` to `into`. Of two claims that brought the person, the earliest stays,
   * and a claim that is already rejected gives way to a live one. The other, and a claim between
   * the two accounts, becomes `rejected` with the reason `merged`, and the unclaimed rewards through
   * it are cancelled. The friends of `from` become friends of `into`. A claim whose inviter came
   * through one of the two accounts would close a circle, so it does not stay. The claim that stays
   * takes the time of the merge as `recover_from`. A second run changes that time only.
   */
  async move(tx: Db, pair: AccountPair): Promise<void> {
    const { tenantId, from, into } = pair;
    const own = await tx
      .select()
      .from(claims)
      .where(and(eq(claims.tenantId, tenantId), inArray(claims.inviteeId, [from, into])))
      .orderBy(asc(claims.claimedAt), asc(claims.id))
      .for('update');
    const outside = own.filter((c) => c.inviterId !== from && c.inviterId !== into);
    let kept: ClaimRow | undefined;
    for (const claim of outside) if (kept === undefined && claim.state !== 'rejected' && !(await this.cameThrough(tx, pair, claim.inviterId))) kept = claim;
    for (const claim of own) if (claim !== kept && claim.state !== 'rejected') await this.reject(tx, claim);
    const survivor = kept ?? outside[0];
    if (survivor?.inviteeId === from) {
      const other = own.find((c) => c.inviteeId === into);
      if (other !== undefined) await this.swap(tx, pair, survivor, other);
      else await tx.update(claims).set({ inviteeId: into }).where(and(eq(claims.tenantId, tenantId), eq(claims.id, survivor.id)));
    }
    await tx
      .update(claims)
      .set({ inviterId: into })
      .where(and(eq(claims.tenantId, tenantId), eq(claims.inviterId, from), ne(claims.inviteeId, into)));
    if (kept !== undefined) await tx.update(claims).set({ recoverFrom: this.now() }).where(and(eq(claims.tenantId, tenantId), eq(claims.id, kept.id)));
  }

  private now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** True when `userId` came, at any level, through one of the two accounts. */
  private async cameThrough(tx: Db, { tenantId, from, into }: AccountPair, userId: string): Promise<boolean> {
    const found = await tx.execute(sql`
      with recursive up (id) as (
        select ${userId}::uuid
        union
        select c.inviter_id from up join ${claims} c on c.invitee_id = up.id where c.tenant_id = ${tenantId} and c.state <> 'rejected'
      ) select 1 from up where id in (${from}::uuid, ${into}::uuid) limit 1`);
    return (found as unknown as { rows: unknown[] }).rows.length > 0;
  }

  /**
   * Gives `into` the surviving claim and leaves the other one on `from`. The unique index on the
   * invitee checks each row write, so the other claim waits under an id that no user has.
   */
  private async swap(tx: Db, { tenantId, from, into }: AccountPair, survivor: ClaimRow, other: ClaimRow): Promise<void> {
    await tx.update(claims).set({ inviteeId: randomUUID() }).where(and(eq(claims.tenantId, tenantId), eq(claims.id, other.id)));
    await tx.update(claims).set({ inviteeId: into }).where(and(eq(claims.tenantId, tenantId), eq(claims.id, survivor.id)));
    await tx
      .update(claims)
      .set({ inviteeId: from, inviterId: other.inviterId === from ? into : other.inviterId })
      .where(and(eq(claims.tenantId, tenantId), eq(claims.id, other.id)));
  }

  private async reject(tx: Db, claim: ClaimRow): Promise<void> {
    if (claim.state === 'confirmed') await this.deps.rewards.cancelThroughClaim(claim, { tx });
    await tx
      .update(claims)
      .set({ state: 'rejected', reason: MERGED_REASON, settledAt: this.now() })
      .where(and(eq(claims.tenantId, claim.tenantId), eq(claims.id, claim.id)));
    await this.deps.events?.emit(referralRejected, { ...payloadOf(claim), from: claim.state as ClaimState, reason: MERGED_REASON, actorId: 'system' }, { tx });
  }
}
