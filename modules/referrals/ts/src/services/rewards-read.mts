// The reads of rewards for the app: the balance of each kind from the totals, the history rows,
// and what a user earned from each person and at each level. Only live rows count in the sums.
import type { Db } from '@launchwrighthq/db';
import { and, desc, eq, inArray, isNull, lt, or, sql, sum } from 'drizzle-orm';
import { rewards, rewardTotals } from '../schema.mts';
import type { NamedRegistry } from './registry.mts';
import type { RewardKind } from './reward-kinds.mts';
import type { RewardRow } from './rewards.mts';
import { payableOf, unfoldedCuts } from './rewards-payable.mts';

export interface RewardBalance {
  kind: string;
  unit: string;
  scale: number;
  earned: number;
  claimed: number;
  cancelled: number;
  /** What an open dispute keeps from a claim. */
  held: number;
  /** `earned - claimed - cancelled - held`. */
  toClaim: number;
  /** The text of `toClaim` for a person. */
  display: string;
  /** False for a kind without a payout writer. */
  claimable: boolean;
  /** What a claim pays now: the whole payout units of `toClaim`, in the stored unit. */
  payable: number;
}

/** What refunds left of a live reward. */
const worth = sql`${rewards.amount} - ${rewards.reducedAmount}`;

/** The value of what refunds left, rounded down per reward. */
const worthValue = sql`div(${rewards.valueMinor}::numeric * (${worth}), ${rewards.amount})`;

/** Amounts by kind. */
export type KindAmounts = Record<string, number>;

export class RewardReader {
  constructor(
    protected readonly db: Db,
    protected readonly deps: {
      kinds: NamedRegistry<RewardKind>;
      /** The currency of the money values. A reward with a value in another currency adds nothing to them. */
      currency: string;
    },
  ) {}

  /** The folded totals of a user, one per kind, in kind order. A kind that no module registers is left out. */
  async balances(tenantId: string, userId: string): Promise<RewardBalance[]> {
    const t = rewardTotals;
    const rows = await this.db
      .select()
      .from(t)
      .where(and(eq(t.tenantId, tenantId), eq(t.userId, userId)))
      .orderBy(t.kind);
    const cuts = await unfoldedCuts(this.db, tenantId, userId);
    return rows.flatMap((r) => {
      const kind = this.deps.kinds.find(r.kind);
      if (kind === undefined) return [];
      const toClaim = r.earned - r.claimed - r.cancelled - r.held;
      return [{ kind: r.kind, unit: kind.unit, scale: kind.scale, earned: r.earned, claimed: r.claimed, cancelled: r.cancelled, held: r.held, toClaim, display: kind.display(toClaim), claimable: kind.payout !== undefined, payable: payableOf(kind, r, cuts.get(r.kind) ?? 0) }];
    });
  }

  /** The rewards of an earner, newest first, before the cursor row when one is given. */
  history(tenantId: string, earnerId: string, page: { limit: number; before?: { createdAt: Date; id: string } }): Promise<RewardRow[]> {
    const r = rewards;
    const before = page.before;
    return this.db
      .select()
      .from(r)
      .where(
        and(
          eq(r.tenantId, tenantId),
          eq(r.earnerId, earnerId),
          before === undefined ? undefined : or(lt(r.createdAt, before.createdAt), and(eq(r.createdAt, before.createdAt), lt(r.id, before.id))),
        ),
      )
      .orderBy(desc(r.createdAt), desc(r.id))
      .limit(page.limit);
  }

  /** What an earner earned from each source user, by kind, live rewards only. */
  async bySource(tenantId: string, earnerId: string, sourceUserIds?: readonly string[]): Promise<Map<string, KindAmounts>> {
    const r = rewards;
    if (sourceUserIds !== undefined && sourceUserIds.length === 0) return new Map();
    const rows = await this.db
      .select({ key: r.sourceUserId, kind: r.kind, amount: sum(worth).mapWith(Number) })
      .from(r)
      .where(and(eq(r.tenantId, tenantId), eq(r.earnerId, earnerId), isNull(r.cancelledAt), sourceUserIds === undefined ? undefined : inArray(r.sourceUserId, [...sourceUserIds])))
      .groupBy(r.sourceUserId, r.kind);
    return group(rows);
  }

  /** The money value of the live rewards that an earner got from each source user, in minor units of the reward currency. */
  async valueBySource(tenantId: string, earnerId: string, sourceUserIds?: readonly string[]): Promise<Map<string, number>> {
    if (sourceUserIds !== undefined && sourceUserIds.length === 0) return new Map();
    const r = rewards;
    const rows = await this.db
      .select({ userId: r.sourceUserId, value: sum(worthValue).mapWith(Number) })
      .from(r)
      .where(and(this.valued(tenantId, earnerId), sourceUserIds === undefined ? undefined : inArray(r.sourceUserId, [...sourceUserIds])))
      .groupBy(r.sourceUserId);
    return new Map(rows.map((row) => [row.userId, row.value]));
  }

  /** The money value of every live reward of an earner, in minor units of the reward currency. */
  async value(tenantId: string, earnerId: string): Promise<number> {
    const [row] = await this.db
      .select({ value: sql`coalesce(sum(${worthValue}), 0)`.mapWith(Number) })
      .from(rewards)
      .where(this.valued(tenantId, earnerId));
    return row?.value ?? 0;
  }

  private valued(tenantId: string, earnerId: string) {
    return and(eq(rewards.tenantId, tenantId), eq(rewards.earnerId, earnerId), isNull(rewards.cancelledAt), eq(rewards.currency, this.deps.currency));
  }

  /** What an earner earned at each level, by kind, live rewards only. */
  async byLevel(tenantId: string, earnerId: string): Promise<Map<number, KindAmounts>> {
    const r = rewards;
    const rows = await this.db
      .select({ key: r.depth, kind: r.kind, amount: sum(worth).mapWith(Number) })
      .from(r)
      .where(and(eq(r.tenantId, tenantId), eq(r.earnerId, earnerId), isNull(r.cancelledAt)))
      .groupBy(r.depth, r.kind);
    return group(rows);
  }
}

function group<K>(rows: ReadonlyArray<{ key: K; kind: string; amount: number }>): Map<K, KindAmounts> {
  const out = new Map<K, KindAmounts>();
  for (const row of rows) out.set(row.key, { ...out.get(row.key), [row.kind]: row.amount });
  return out;
}
