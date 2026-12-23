// The network rates and their history. A change appends a row with the time it starts, and a
// reward takes the rates in force at the time it is earned, so a change never rewrites a past
// reward. With no row, the rates of `referrals.network.rates` apply.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, desc, eq, lte } from 'drizzle-orm';
import { rateHistory } from '../schema.mts';

export type RateRow = typeof rateHistory.$inferSelect;

/** 100% in basis points. */
export const FULL_RATE = 10_000;

export interface RateDeps {
  /** The count of levels: a new rates list holds one rate per level. */
  depth: number;
  /** The rates of the config, in force before the first row. */
  rates: readonly number[];
  clock?: Clock;
}

export class RateService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: RateDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * The rates in force at `at`, one per level in basis points, level 1 first. A stored list can be
   * from another depth: a level that it lacks takes the config rate, and a level too many is cut.
   */
  async at(tenantId: string, at: Date, opts: WriteOptions = {}): Promise<number[]> {
    const db = opts.tx ?? this.db;
    const [row] = await db
      .select({ rates: rateHistory.rates })
      .from(rateHistory)
      .where(and(eq(rateHistory.tenantId, tenantId), lte(rateHistory.fromAt, at)))
      .orderBy(desc(rateHistory.fromAt), desc(rateHistory.createdAt))
      .limit(1);
    const stored = row?.rates ?? [];
    return Array.from({ length: this.deps.depth }, (_, i) => stored[i] ?? this.deps.rates[i] ?? 0);
  }

  /**
   * Appends new rates from `by.fromAt` (default now). Refuses with 400 a list whose length is not
   * the depth (`referrals.rates.levels`), a rate outside 0 to 10 000 basis points
   * (`referrals.rates.range`), and a start in the past (`referrals.rates.past`).
   */
  async set(tenantId: string, rates: readonly number[], by: { actorId: string; fromAt?: Date; reason?: string }, opts: WriteOptions = {}): Promise<RateRow> {
    if (opts.tx !== undefined) return withTx(this, opts.tx).set(tenantId, rates, by);
    if (rates.length !== this.deps.depth) {
      throw new HttpError(400, 'referrals.rates.levels', `Give ${this.deps.depth} rates, one per level; ${rates.length} came.`, { context: { depth: this.deps.depth, rates: rates.length } });
    }
    if (rates.some((r) => !Number.isInteger(r) || r < 0 || r > FULL_RATE)) {
      throw new HttpError(400, 'referrals.rates.range', `Each rate is an integer from 0 to ${FULL_RATE} basis points.`);
    }
    const now = this.now();
    const fromAt = by.fromAt ?? now;
    if (fromAt.getTime() < now.getTime()) throw new HttpError(400, 'referrals.rates.past', 'New rates cannot start in the past.', { context: { fromAt: fromAt.toISOString() } });
    const [row] = await this.db
      .insert(rateHistory)
      .values({ tenantId, rates: [...rates], fromAt, actorId: by.actorId, reason: by.reason ?? null, createdAt: now })
      .returning();
    return row as RateRow;
  }

  /** Every rates row of a tenant, oldest first. */
  history(tenantId: string): Promise<RateRow[]> {
    return this.db.select().from(rateHistory).where(eq(rateHistory.tenantId, tenantId)).orderBy(asc(rateHistory.fromAt), asc(rateHistory.createdAt));
  }
}
