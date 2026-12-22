// What a reward claim can pay now: the balance of the app and the claim itself read the same rule.
import type { Db } from '@launchwrighthq/db';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { rewards } from '../schema.mts';
import type { RewardKind } from './reward-kinds.mts';

/** The amounts of one kind that decide what is left to claim. */
export interface RewardSums {
  earned: number;
  claimed: number;
  cancelled: number;
  held: number;
}

/** The whole payout units that a claim pays, in the stored unit. 0 for a kind without a payout writer. */
export function payableOf(kind: RewardKind, sums: RewardSums, cut: number): number {
  if (kind.payout === undefined) return 0;
  const step = 10 ** kind.scale;
  return Math.max(0, Math.floor((sums.earned - sums.claimed - sums.cancelled - sums.held - cut) / step) * step);
}

/** What refunds, disputes and rejections took of the folded rewards by kind, and no fold has read yet. */
export async function unfoldedCuts(db: Db, tenantId: string, userId: string): Promise<Map<string, number>> {
  const r = rewards;
  const worth = sql`case when ${r.cancelledAt} is null and ${r.heldAt} is null then ${r.amount} - ${r.reducedAmount} else 0 end`;
  const rows = await db
    .select({ kind: r.kind, cut: sql`sum(greatest(0, ${r.amount} - ${r.countedReduced} - ${r.countedHeld} - ${worth}))`.mapWith(Number) })
    .from(r)
    .where(and(eq(r.tenantId, tenantId), eq(r.earnerId, userId), isNotNull(r.refoldAt)))
    .groupBy(r.kind);
  return new Map(rows.map((row) => [row.kind, row.cut]));
}
