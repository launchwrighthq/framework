// The fold: the one writer of `earned` and `cancelled` in the reward totals. It runs on one
// replica, so no two writers queue on the total of a busy inviter. It locks reward rows before
// totals, and totals in (user, kind) order, as the reward claim does.
import type { Db } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { rewards, rewardTotals } from '../schema.mts';

/** The reward rows that one fold transaction reads. */
export const FOLD_BATCH = 5000;

interface Sum {
  tenantId: string;
  userId: string;
  kind: string;
  earned: number;
  cancelled: number;
}

const byKey = (a: Sum, b: Sum): number => (a.userId === b.userId ? (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) : a.userId < b.userId ? -1 : 1);

export class RewardFolder {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { clock?: Clock } = {},
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** Folds every unfolded row, one batch per transaction, until a batch comes back short. Gives the rows folded. */
  async fold(batch = FOLD_BATCH): Promise<number> {
    let total = 0;
    for (;;) {
      const n = await this.db.transaction((tx) => this.foldBatch(tx, batch));
      total += n;
      if (n < batch) return total;
    }
  }

  /**
   * One batch: locks the oldest unfolded rows (a row that another transaction holds is skipped),
   * adds a live row to `earned` and a cancelled row to `cancelled`, and marks every row folded. A
   * cancelled row adds no more than what the earner has still to claim: a claimed reward stays paid.
   */
  async foldBatch(tx: Db, batch: number): Promise<number> {
    const rows = await tx
      .select({ id: rewards.id, tenantId: rewards.tenantId, earnerId: rewards.earnerId, kind: rewards.kind, amount: rewards.amount, cancelledAt: rewards.cancelledAt })
      .from(rewards)
      .where(isNull(rewards.foldedAt))
      .orderBy(asc(rewards.createdAt))
      .limit(batch)
      .for('update', { skipLocked: true });
    if (rows.length === 0) return 0;
    const sums = new Map<string, Sum>();
    for (const r of rows) {
      const key = `${r.earnerId}\n${r.kind}`;
      const hit = sums.get(key) ?? { tenantId: r.tenantId, userId: r.earnerId, kind: r.kind, earned: 0, cancelled: 0 };
      if (r.cancelledAt === null) hit.earned += r.amount;
      else hit.cancelled += r.amount;
      sums.set(key, hit);
    }
    const now = this.now();
    const ordered = [...sums.values()].sort(byKey);
    const earned = ordered.filter((s) => s.earned > 0);
    if (earned.length > 0) {
      const t = rewardTotals;
      await tx
        .insert(t)
        .values(earned.map((s) => ({ tenantId: s.tenantId, userId: s.userId, kind: s.kind, earned: s.earned, earnedAt: now })))
        .onConflictDoUpdate({ target: [t.userId, t.kind], set: { earned: sql`${t.earned} + excluded.earned`, earnedAt: sql`excluded.earned_at` } });
    }
    for (const s of ordered.filter((o) => o.cancelled > 0)) {
      const t = rewardTotals;
      await tx
        .update(t)
        .set({ cancelled: sql`${t.cancelled} + least(${s.cancelled}::bigint, ${t.earned} - ${t.claimed} - ${t.cancelled})` })
        .where(and(eq(t.userId, s.userId), eq(t.kind, s.kind)));
    }
    await tx
      .update(rewards)
      .set({ foldedAt: now })
      .where(
        inArray(
          rewards.id,
          rows.map((r) => r.id),
        ),
      );
    return rows.length;
  }
}
