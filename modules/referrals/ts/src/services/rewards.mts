// Rewards: one row per earner, source and kind, written in the transaction of the source. The
// source is the key, so a replay writes nothing. A cancel never writes a total: it marks the rows,
// and the fold job, the only writer of `earned`, `cancelled` and `held`, reads the marks.
import { type Db, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, type EventBus, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { and, eq, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { rewardEarned } from '../events.mts';
import { type ClaimRow, rewards } from '../schema.mts';
import type { ClaimConfirmation } from './claim-confirmation.mts';
import { type NetworkService, usersThrough } from './network.mts';
import type { NamedRegistry } from './registry.mts';
import type { RewardKind } from './reward-kinds.mts';
import { changeSource, lockSource, markChecked, reducedOf, type RefundedPart, type SourceChange, type SourceRef, sourceState } from './reward-reversals.mts';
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

/** `newest`: the source has no newer dispute, so each other one that is still open ends. */
export interface HoldOptions extends WriteOptions {
  newest?: boolean;
}

export interface RewardDeps {
  kinds: NamedRegistry<RewardKind>;
  sources: NamedRegistry<ShareSource>;
  network: NetworkService;
  /** Confirms the pending claims above a payer that qualify. */
  claims: Pick<ClaimConfirmation, 'confirmAll'>;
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
   * unique key refuses a second row of one earner, source and kind. Money that went back before
   * the accrual counts: a wholly reversed source gives nothing, a part refund a reduced reward, and
   * an open dispute a held one. The pending claims above the source user are asked for their
   * qualifier first, so a payment right after the sign-up earns. Gives the rows it wrote.
   */
  async accrue(input: AccrueInput, opts: WriteOptions = {}): Promise<RewardRow[]> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.accrue(input, { tx }));
    const tx = opts.tx;
    this.checkBases(input);
    await lockSource(tx, input);
    const [seen] = await tx
      .select({ id: rewards.id })
      .from(rewards)
      .where(and(eq(rewards.sourceKind, input.sourceKind), eq(rewards.sourceId, input.sourceId)))
      .limit(1);
    if (seen !== undefined) return [];
    const state = await sourceState(tx, input);
    if (state.whole) return [];
    // The confirm locks its claims for a write, so it comes before the shared locks of `hold`.
    const settled = await this.deps.claims.confirmAll(await this.deps.network.pendingAbove(input.tenantId, input.sourceUserId, { tx }), { tx });
    const sourceUserId = await this.deps.network.hold(input.tenantId, input.sourceUserId, { tx });
    const earners = await this.deps.network.earners(input.tenantId, sourceUserId, { tx });
    const now = this.now();
    const rates = await this.deps.rates.at(input.tenantId, input.at ?? now, { tx });
    const values = earners.flatMap((e) =>
      input.bases.flatMap((b) => {
        const rate = rates[e.depth - 1] ?? 0;
        const amount = shareOf(b.amount, rate);
        const reducedAmount = reducedOf(amount, state.part);
        if (amount - reducedAmount <= 0) return [];
        return [
          {
            tenantId: input.tenantId,
            earnerId: e.userId,
            sourceUserId,
            depth: e.depth,
            sourceKind: input.sourceKind,
            sourceId: input.sourceId,
            kind: b.kind,
            amount,
            reducedAmount,
            heldAt: state.held ? now : null,
            valueMinor: b.valueMinor === undefined ? 0 : shareOf(b.valueMinor, rate),
            currency: b.currency ?? null,
            baseAmount: b.amount,
            createdAt: now,
          },
        ];
      }),
    );
    if (values.length === 0) {
      // Without the mark, the recovery takes the payment for a lost one when the claim confirms later.
      if (!settled && this.deps.sources.get(input.sourceKind).paymentCurrency !== undefined) await markChecked(tx, input, now);
      return [];
    }
    const written = await tx.insert(rewards).values(values).onConflictDoNothing().returning();
    for (const r of written) {
      await this.deps.events?.emit(
        rewardEarned,
        { rewardId: r.id, tenantId: r.tenantId, earnerId: r.earnerId, sourceUserId: r.sourceUserId, depth: r.depth, sourceKind: r.sourceKind, sourceId: r.sourceId, kind: r.kind, amount: r.amount - r.reducedAmount },
        { tx },
      );
    }
    return written;
  }

  /**
   * The whole source went back, such as a refunded payment or a lost dispute: cancels its unclaimed
   * rewards. The source is marked, so a later accrual of it writes nothing. Gives the rows cancelled.
   */
  cancelSource(tenantId: string, sourceKind: string, sourceId: string, opts: WriteOptions = {}): Promise<number> {
    return this.changeSource({ tenantId, sourceKind, sourceId }, { whole: true }, opts);
  }

  /**
   * A part of the source went back: takes the same part of each reward of it. `refundedMinor` is
   * the total of all refunds so far, so a repeated or late call never takes a part twice. A part
   * that covers the source cancels the rewards. Gives the rows changed.
   */
  reduceSource(tenantId: string, sourceKind: string, sourceId: string, part: RefundedPart, opts: WriteOptions = {}): Promise<number> {
    if (part.ofMinor <= 0n || part.refundedMinor < 0n) {
      throw new LaunchwrightError('referrals.reward.refund', `Source ${sourceKind} ${sourceId} gave back ${part.refundedMinor} of ${part.ofMinor}. Give a total of 0 or more, and a size above 0.`, {
        context: { source: sourceKind, sourceId },
      });
    }
    return this.changeSource({ tenantId, sourceKind, sourceId }, { refund: part }, opts);
  }

  /** Dispute `ref` of the source opened: its rewards cannot be claimed. A dispute that ended does not open again. With `newest`, each other open dispute ends. Gives the rows changed. */
  holdSource(tenantId: string, sourceKind: string, sourceId: string, ref: string, { newest = false, ...opts }: HoldOptions = {}): Promise<number> {
    return this.changeSource({ tenantId, sourceKind, sourceId }, { ref, hold: 'open', newest }, opts);
  }

  /** Dispute `ref` of the source was won: its rewards are free when no other dispute is open. Gives the rows changed. */
  releaseSource(tenantId: string, sourceKind: string, sourceId: string, ref: string, { newest = false, ...opts }: HoldOptions = {}): Promise<number> {
    return this.changeSource({ tenantId, sourceKind, sourceId }, { ref, hold: 'closed', newest }, opts);
  }

  /** Marks a source that gives no reward, so the recovery of lost events does not read it again. */
  markChecked(tenantId: string, sourceKind: string, sourceId: string, { tx }: { tx: Db }): Promise<void> {
    return markChecked(tx, { tenantId, sourceKind, sourceId }, this.now());
  }

  /** Cancels the unclaimed rewards that a user earned, such as the closed account of a merge. */
  cancelEarner(tenantId: string, earnerId: string, opts: WriteOptions = {}): Promise<number> {
    return this.cancelWhere(and(eq(rewards.tenantId, tenantId), eq(rewards.earnerId, earnerId)) as SQL, opts);
  }

  /**
   * Cancels the unclaimed rewards that came through a claim, at every level: the earner is the
   * inviter or an ancestor of it, and the source user is the invitee or a person below it. Call it
   * in the transaction that takes the claim out of `confirmed`.
   */
  cancelThroughClaim(claim: Pick<ClaimRow, 'id' | 'tenantId' | 'inviterId' | 'inviteeId'>, opts: WriteOptions = {}): Promise<number> {
    const { above, below } = usersThrough(claim);
    return this.cancelWhere(and(eq(rewards.tenantId, claim.tenantId), sql`${rewards.earnerId} in ${above}`, sql`${rewards.sourceUserId} in ${below}`) as SQL, opts);
  }

  /** Names `into` as the source user of the rewards that came from `from`: after a merge, one person made both. */
  async moveSourceUser(tenantId: string, from: string, into: string, opts: WriteOptions = {}): Promise<void> {
    await (opts.tx ?? this.db)
      .update(rewards)
      .set({ sourceUserId: into })
      .where(and(eq(rewards.tenantId, tenantId), eq(rewards.sourceUserId, from)));
  }

  /** Stores a change of a source and brings its live rewards to the state after it. */
  private async changeSource(ref: SourceRef, change: SourceChange, opts: WriteOptions): Promise<number> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.changeSource(ref, change, { tx }));
    const tx = opts.tx;
    const now = this.now();
    const { whole, held, part } = await changeSource(tx, ref, change, now);
    const r = rewards;
    const ofSource = and(eq(r.tenantId, ref.tenantId), eq(r.sourceKind, ref.sourceKind), eq(r.sourceId, ref.sourceId)) as SQL;
    if (whole) return this.cancelWhere(ofSource, { tx });
    // The number of `reducedOf`, for every row in one statement. `div` cuts to a whole number.
    const reduced =
      part === null ? sql`0::bigint` : sql`(${r.amount} - div(${r.amount}::numeric * ${(part.ofMinor - part.refundedMinor).toString()}::numeric, ${part.ofMinor.toString()}::numeric))::bigint`;
    const at = sql`${now.toISOString()}::timestamptz`;
    const changed = await tx
      .update(r)
      .set({ reducedAmount: reduced, heldAt: held ? sql`coalesce(${r.heldAt}, ${at})` : null, refoldAt: sql`case when ${r.foldedAt} is null then null else ${at} end` })
      .where(and(ofSource, isNull(r.cancelledAt), or(sql`${r.reducedAmount} <> ${reduced}`, held ? isNull(r.heldAt) : isNotNull(r.heldAt))))
      .returning({ id: r.id });
    return changed.length;
  }

  /**
   * A live row that no fold has read is cancelled and marked folded at once: it never counts. A
   * folded row is marked for the next fold, which moves it to `cancelled` as far as the earner has
   * not claimed it. The update waits for a row that a fold holds and then reads its new `folded_at`.
   */
  private async cancelWhere(where: SQL, opts: WriteOptions): Promise<number> {
    const r = rewards;
    const now = this.now();
    const at = sql`${now.toISOString()}::timestamptz`;
    const rows = await (opts.tx ?? this.db)
      .update(r)
      .set({ cancelledAt: now, foldedAt: sql`coalesce(${r.foldedAt}, ${at})`, refoldAt: sql`case when ${r.foldedAt} is null then null else ${at} end` })
      .where(and(where, isNull(r.cancelledAt)))
      .returning({ id: r.id });
    return rows.length;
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
