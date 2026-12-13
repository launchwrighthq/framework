// Rewards: one row per earner, source and kind, written in the transaction of the source. The
// source is the key, so a replay writes nothing. A cancel never writes a total: it marks the rows,
// and the fold job, the only writer of `earned` and `cancelled`, reads the marks.
import { type Db, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, type EventBus, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { and, eq, isNotNull, isNull, type SQL } from 'drizzle-orm';
import { rewardEarned } from '../events.mts';
import { rewards } from '../schema.mts';
import type { NetworkService } from './network.mts';
import type { NamedRegistry } from './registry.mts';
import type { RewardKind } from './reward-kinds.mts';
import { FULL_RATE, type RateService } from './rewards-rates.mts';
import type { ShareSource } from './share-sources.mts';

export type RewardRow = typeof rewards.$inferSelect;

/** What a source gives in one kind: the base that each earner takes a rate of. */
export interface RewardBase {
  kind: string;
  /** The base in the stored unit of the kind. */
  amount: number;
  /** The value of the base in minor units of `currency`, when it has one. */
  valueMinor?: number;
  currency?: string;
}

export interface AccrueInput {
  tenantId: string;
  /** A name in `SHARE_SOURCES`. */
  sourceKind: string;
  /** The id of the fact in its source, such as the payment id. */
  sourceId: string;
  /** The user whose fact it is. The earners are the ancestors of this user. */
  sourceUserId: string;
  bases: readonly RewardBase[];
  /** The time of the fact, which picks the rates. Default now. */
  at?: Date;
}

export interface RewardDeps {
  kinds: NamedRegistry<RewardKind>;
  sources: NamedRegistry<ShareSource>;
  network: NetworkService;
  rates: RateService;
  events?: EventBus;
  clock?: Clock;
}

/** One earner's share of `base` at `rate` basis points, rounded down: a share never pays above its rate. */
export function shareOf(base: number, rate: number): number {
  return Number((BigInt(base) * BigInt(rate)) / BigInt(FULL_RATE));
}

export class RewardService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: RewardDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * Writes the reward of each earner up to the depth, per base: `base × rate(level)`, with the
   * rates in force at `input.at`. A source that has a reward already writes nothing, and the
   * unique key refuses a second row of one earner, source and kind. Gives the rows it wrote.
   */
  async accrue(input: AccrueInput, opts: WriteOptions = {}): Promise<RewardRow[]> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.accrue(input, { tx }));
    const tx = opts.tx;
    this.checkBases(input);
    const [seen] = await tx
      .select({ id: rewards.id })
      .from(rewards)
      .where(and(eq(rewards.sourceKind, input.sourceKind), eq(rewards.sourceId, input.sourceId)))
      .limit(1);
    if (seen !== undefined) return [];
    const earners = await this.deps.network.earners(input.tenantId, input.sourceUserId, { tx });
    if (earners.length === 0) return [];
    const now = this.now();
    const rates = await this.deps.rates.at(input.tenantId, input.at ?? now, { tx });
    const values = earners.flatMap((e) =>
      input.bases.flatMap((b) => {
        const rate = rates[e.depth - 1] ?? 0;
        const amount = shareOf(b.amount, rate);
        if (amount <= 0) return [];
        return [
          {
            tenantId: input.tenantId,
            earnerId: e.userId,
            sourceUserId: input.sourceUserId,
            depth: e.depth,
            sourceKind: input.sourceKind,
            sourceId: input.sourceId,
            kind: b.kind,
            amount,
            valueMinor: b.valueMinor === undefined ? 0 : shareOf(b.valueMinor, rate),
            currency: b.currency ?? null,
            baseAmount: b.amount,
            createdAt: now,
          },
        ];
      }),
    );
    if (values.length === 0) return [];
    const written = await tx.insert(rewards).values(values).onConflictDoNothing().returning();
    for (const r of written) {
      await this.deps.events?.emit(
        rewardEarned,
        { rewardId: r.id, tenantId: r.tenantId, earnerId: r.earnerId, sourceUserId: r.sourceUserId, depth: r.depth, sourceKind: r.sourceKind, sourceId: r.sourceId, kind: r.kind, amount: r.amount },
        { tx },
      );
    }
    return written;
  }

  /** Cancels the unclaimed rewards of one source, such as a refunded payment. Gives the rows cancelled. */
  cancelSource(tenantId: string, sourceKind: string, sourceId: string, opts: WriteOptions = {}): Promise<number> {
    return this.cancelWhere(and(eq(rewards.tenantId, tenantId), eq(rewards.sourceKind, sourceKind), eq(rewards.sourceId, sourceId)) as SQL, opts);
  }

  /** Cancels the unclaimed rewards that a user earned, such as the merged account of a merge. */
  cancelEarner(tenantId: string, earnerId: string, opts: WriteOptions = {}): Promise<number> {
    return this.cancelWhere(and(eq(rewards.tenantId, tenantId), eq(rewards.earnerId, earnerId)) as SQL, opts);
  }

  /**
   * A live row that no fold has read is cancelled and marked folded at once: it never counts. A
   * folded row is cancelled and marked unfolded, so the next fold moves it to `cancelled`, as far
   * as the earner has not claimed it. The first update waits for a row that a fold holds, and the
   * second then finds it folded.
   */
  private async cancelWhere(where: SQL, opts: WriteOptions): Promise<number> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.cancelWhere(where, { tx }));
    const tx = opts.tx;
    const now = this.now();
    const fresh = await tx
      .update(rewards)
      .set({ cancelledAt: now, foldedAt: now })
      .where(and(where, isNull(rewards.cancelledAt), isNull(rewards.foldedAt)))
      .returning({ id: rewards.id });
    const folded = await tx
      .update(rewards)
      .set({ cancelledAt: now, foldedAt: null })
      .where(and(where, isNull(rewards.cancelledAt), isNotNull(rewards.foldedAt)))
      .returning({ id: rewards.id });
    return fresh.length + folded.length;
  }

  /** Throws for an unknown source or kind, a kind that the source does not name, a kind twice, or a base that is not a whole number. */
  private checkBases(input: AccrueInput): void {
    const source = this.deps.sources.get(input.sourceKind);
    const seen = new Set<string>();
    for (const b of input.bases) {
      this.deps.kinds.get(b.kind);
      const fail = (code: string, message: string): never => {
        throw new LaunchwrightError(code, message, { context: { source: input.sourceKind, sourceId: input.sourceId, kind: b.kind } });
      };
      if (!source.kinds.includes(b.kind)) fail('referrals.reward.kind', `Share source "${source.name}" does not give kind "${b.kind}".`);
      if (seen.has(b.kind)) fail('referrals.reward.kind_twice', `Source ${input.sourceKind} ${input.sourceId} gives kind "${b.kind}" twice.`);
      if (!Number.isSafeInteger(b.amount) || b.amount < 0) fail('referrals.reward.base', `The base of kind "${b.kind}" is ${b.amount}. Give a whole number of the stored unit.`);
      seen.add(b.kind);
    }
  }
}
