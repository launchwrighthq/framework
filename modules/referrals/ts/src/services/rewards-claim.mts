// One reward claim: the whole units to claim of each kind that has a payout writer, paid through
// each writer in one transaction, keyed on the retry key of the client. The claim locks the
// totals rows of the user first, so a second press of one user waits and then finds its key.
import { asTenant, type Db, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { rewardClaims, rewards, rewardTotals } from '../schema.mts';
import type { NamedRegistry } from './registry.mts';
import type { RewardKind } from './reward-kinds.mts';

export type RewardClaimRow = typeof rewardClaims.$inferSelect;

export interface ClaimRewardsResult {
  /** The claim row, or null when nothing was payable. */
  claim: RewardClaimRow | null;
  /** True when the key was used before: the result is the first claim, and nothing more is paid. */
  replay: boolean;
  /** The amount paid per kind, in the stored unit of the kind. */
  amounts: Record<string, number>;
}

/** The longest retry key. */
export const CLAIM_KEY_MAX = 200;

type Total = { kind: string; earned: number; claimed: number; cancelled: number; held: number };

export class RewardClaimService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { kinds: NamedRegistry<RewardKind>; clock?: Clock },
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * Pays what the user has to claim, kind by kind, through the payout writer of each kind. A kind
   * without a writer stays to claim, and so does a reward with an open dispute. A key used before gives the first claim back and pays nothing.
   * Refuses an empty or long key with 400 `referrals.rewards.key`.
   */
  async claim(tenantId: string, userId: string, key: string, opts: WriteOptions = {}): Promise<ClaimRewardsResult> {
    if (key.trim() === '' || key.length > CLAIM_KEY_MAX) throw new HttpError(400, 'referrals.rewards.key', `A claim needs a retry key of 1 to ${CLAIM_KEY_MAX} characters.`);
    if (opts.tx === undefined) return this.db.transaction((tx) => this.claim(tenantId, userId, key, { tx }));
    const tx = opts.tx;
    const t = rewardTotals;
    const totals: Total[] = await tx
      .select({ kind: t.kind, earned: t.earned, claimed: t.claimed, cancelled: t.cancelled, held: t.held })
      .from(t)
      .where(and(eq(t.tenantId, tenantId), eq(t.userId, userId)))
      .orderBy(asc(t.kind))
      .for('update');
    const replay = await this.byKey(tx, userId, key);
    if (replay !== undefined) return { claim: replay, replay: true, amounts: replay.amounts };
    const plan = this.plan(totals, await this.unfoldedCuts(tx, tenantId, userId));
    if (plan.length === 0) return { claim: null, replay: false, amounts: {} };
    const amounts = Object.fromEntries(plan.map((p) => [p.kind.name, p.amount]));
    const now = this.now();
    const [row] = await tx.insert(rewardClaims).values({ tenantId, userId, key, amounts, createdAt: now }).onConflictDoNothing().returning();
    if (row === undefined) {
      const first = (await this.byKey(tx, userId, key)) as RewardClaimRow;
      return { claim: first, replay: true, amounts: first.amounts };
    }
    for (const p of plan) {
      await asTenant(tenantId, () => p.kind.payout?.({ tx, tenantId, userId, claimId: row.id, units: p.amount / 10 ** p.kind.scale, amount: p.amount, now }));
      await tx
        .update(t)
        .set({ claimed: sql`${t.claimed} + ${p.amount}::bigint` })
        .where(and(eq(t.userId, userId), eq(t.kind, p.kind.name)));
    }
    return { claim: row, replay: false, amounts };
  }

  /** The whole payout units to claim of each kind that has a payout writer. */
  private plan(totals: readonly Total[], cuts: ReadonlyMap<string, number>): Array<{ kind: RewardKind; amount: number }> {
    return totals.flatMap((row) => {
      const kind = this.deps.kinds.find(row.kind);
      if (kind?.payout === undefined) return [];
      const step = 10 ** kind.scale;
      const amount = Math.floor((row.earned - row.claimed - row.cancelled - row.held - (cuts.get(row.kind) ?? 0)) / step) * step;
      return amount > 0 ? [{ kind, amount }] : [];
    });
  }

  /** What refunds, disputes and rejections took of the folded rewards by kind, and no fold has read yet. */
  private async unfoldedCuts(tx: Db, tenantId: string, userId: string): Promise<Map<string, number>> {
    const r = rewards;
    const worth = sql`case when ${r.cancelledAt} is null and ${r.heldAt} is null then ${r.amount} - ${r.reducedAmount} else 0 end`;
    const rows = await tx
      .select({ kind: r.kind, cut: sql`sum(greatest(0, ${r.amount} - ${r.countedReduced} - ${r.countedHeld} - ${worth}))`.mapWith(Number) })
      .from(r)
      .where(and(eq(r.tenantId, tenantId), eq(r.earnerId, userId), isNotNull(r.refoldAt)))
      .groupBy(r.kind);
    return new Map(rows.map((row) => [row.kind, row.cut]));
  }

  private async byKey(tx: Db, userId: string, key: string): Promise<RewardClaimRow | undefined> {
    const [row] = await tx
      .select()
      .from(rewardClaims)
      .where(and(eq(rewardClaims.userId, userId), eq(rewardClaims.key, key)))
      .limit(1);
    return row;
  }
}
