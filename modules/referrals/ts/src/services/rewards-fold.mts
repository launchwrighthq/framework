// The fold: the one writer of `earned`, `cancelled` and `held` in the reward totals. It runs on one
// replica, so no two writers queue on the total of a busy inviter. It locks reward rows before
// totals, and totals in (user, kind) order, as the reward claim does.
import type { Db } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, isNotNull, isNull, type SQL, sql } from 'drizzle-orm';
import { rewards, rewardTotals } from '../schema.mts';

/** The reward rows that one fold transaction reads. */
export const FOLD_BATCH = 5000;

type Total = typeof rewardTotals.$inferSelect;

const COLUMNS = {
  id: rewards.id,
  tenantId: rewards.tenantId,
  earnerId: rewards.earnerId,
  kind: rewards.kind,
  amount: rewards.amount,
  reducedAmount: rewards.reducedAmount,
  cancelledAt: rewards.cancelledAt,
  heldAt: rewards.heldAt,
  foldedAt: rewards.foldedAt,
  countedReduced: rewards.countedReduced,
  countedHeld: rewards.countedHeld,
};
type Row = Pick<typeof rewards.$inferSelect, keyof typeof COLUMNS>;

const tenantsOf = (rows: readonly Row[]): string[] => [...new Set(rows.map((r) => r.tenantId))];
const keyOf = (r: { userId: string; kind: string }): string => `${r.userId}\n${r.kind}`;
const leftOf = (t: Total): number => t.earned - t.claimed - t.cancelled - t.held;

/** What went back of a row, and what a dispute keeps from a claim. */
const goneOf = (r: Row): number => (r.cancelledAt === null ? r.reducedAmount : r.amount);
const keptOf = (r: Row): number => (r.cancelledAt === null && r.heldAt !== null ? r.amount - r.reducedAmount : 0);

/**
 * Adds the rows of one earner and kind to `total`. A cut or a hold takes no more than what the
 * earner has still to claim: a claimed reward stays paid. The holds that end free their part first.
 * Gives what `held` now counts of each row.
 */
function addTo(total: Total, rows: readonly Row[], now: Date): Map<string, number> {
  for (const r of rows) total.held -= r.countedHeld;
  for (const r of rows) {
    // A cancelled row that is not folded is in `earned` already.
    if (r.foldedAt === null && r.cancelledAt === null) {
      total.earned += r.amount;
      total.earnedAt = now;
    }
    total.cancelled += Math.min(Math.max(0, goneOf(r) - r.countedReduced), leftOf(total));
  }
  const held = new Map<string, number>();
  for (const r of rows) {
    const part = Math.min(keptOf(r), leftOf(total));
    total.held += part;
    held.set(r.id, part);
  }
  return held;
}

export class RewardFolder {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { clock?: Clock } = {},
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** Folds every new and every changed row, one batch per transaction, until a batch comes back short. Gives the rows folded. */
  async fold(batch = FOLD_BATCH): Promise<number> {
    let total = 0;
    for (;;) {
      const n = await this.db.transaction((tx) => this.foldBatch(tx, batch));
      total += n;
      if (n < batch) return total;
    }
  }

  /**
   * One batch: locks the oldest changed rows and then the oldest new ones (a row that another
   * transaction holds is skipped), moves the totals by what each row differs from its counted parts,
   * and stores the counted parts.
   */
  async foldBatch(tx: Db, batch: number): Promise<number> {
    const changed = await this.lockRows(tx, isNotNull(rewards.refoldAt), batch);
    const fresh = changed.length < batch ? await this.lockRows(tx, isNull(rewards.foldedAt), batch - changed.length) : [];
    const rows = [...changed, ...fresh];
    if (rows.length === 0) return 0;
    const now = this.now();
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const key = keyOf({ userId: r.earnerId, kind: r.kind });
      const group = groups.get(key);
      if (group === undefined) groups.set(key, [r]);
      else group.push(r);
    }
    const totals = await this.lockTotals(tx, rows, now);
    const held = new Map<string, number>();
    for (const total of totals) for (const [id, part] of addTo(total, groups.get(keyOf(total)) ?? [], now)) held.set(id, part);
    await this.writeTotals(tx, totals);
    await this.writeRows(tx, rows, held, now);
    return rows.length;
  }

  private lockRows(tx: Db, where: SQL, limit: number): Promise<Row[]> {
    return tx.select(COLUMNS).from(rewards).where(where).orderBy(asc(rewards.createdAt)).limit(limit).for('update', { skipLocked: true });
  }

  /** The totals of the earners of `rows`, made when missing and locked. The key is the user and the kind, with no tenant. */
  private async lockTotals(tx: Db, rows: readonly Row[], now: Date): Promise<Total[]> {
    const t = rewardTotals;
    const wanted = new Map(rows.map((r) => [keyOf({ userId: r.earnerId, kind: r.kind }), { tenantId: r.tenantId, userId: r.earnerId, kind: r.kind, earnedAt: now }]));
    const keys = [...wanted.keys()].sort();
    await tx
      .insert(t)
      .values(keys.flatMap((key) => wanted.get(key) ?? []))
      .onConflictDoNothing();
    const users = [...new Set(rows.map((r) => r.earnerId))];
    const found = await tx.select().from(t).where(inArray(t.userId, users)).orderBy(asc(t.userId), asc(t.kind)).for('update');
    return found.filter((r) => wanted.has(keyOf(r)));
  }

  /** Writes the new values of locked totals in one statement. The rows exist, so each insert becomes an update. */
  private async writeTotals(tx: Db, totals: Total[]): Promise<void> {
    const t = rewardTotals;
    await tx
      .insert(t)
      .values(totals)
      .onConflictDoUpdate({
        target: [t.userId, t.kind],
        set: { earned: sql`excluded.earned`, cancelled: sql`excluded.cancelled`, held: sql`excluded.held`, earnedAt: sql`excluded.earned_at` },
      });
  }

  /** Marks the rows folded with their counted parts. A row whose hold found less to claim gets its own number. */
  private async writeRows(tx: Db, rows: readonly Row[], held: ReadonlyMap<string, number>, now: Date): Promise<void> {
    const r = rewards;
    await tx
      .update(r)
      .set({
        foldedAt: sql`coalesce(${r.foldedAt}, ${now.toISOString()}::timestamptz)`,
        refoldAt: null,
        countedReduced: sql`case when ${r.cancelledAt} is null then ${r.reducedAmount} else ${r.amount} end`,
        countedHeld: sql`case when ${r.cancelledAt} is null and ${r.heldAt} is not null then ${r.amount} - ${r.reducedAmount} else 0 end`,
      })
      .where(
        and(
          inArray(r.tenantId, tenantsOf(rows)),
          inArray(
            r.id,
            rows.map((row) => row.id),
          ),
        ),
      );
    for (const row of rows) {
      const part = held.get(row.id) ?? 0;
      if (part !== keptOf(row)) await tx.update(r).set({ countedHeld: part }).where(and(eq(r.tenantId, row.tenantId), eq(r.id, row.id)));
    }
  }
}
