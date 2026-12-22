// The readers of the partner ledger: the balances, the earned sums and the earnings table. Every
// figure is a sum of lines. A hold ends by time: a line counts as pending until its
// `available_at`, then as available, so no job writes a release line.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, gt, gte, inArray, lt, lte, min, sql, sum } from 'drizzle-orm';
import { ledger, payouts } from '../schema.mts';

/** The lines that earn: shares, their refunds and goal prices. Settlement lines move money out and back. */
export const EARNING_KINDS = ['share', 'refund', 'cpa'] as const;

/** The grouping of the earnings table. */
export const EARNING_GROUPS = ['day', 'week', 'month'] as const;
export type EarningGroup = (typeof EARNING_GROUPS)[number];

export interface Balance {
  /** Every line available now, settlement lines included: what a request takes. */
  availableMinor: number;
  /** Every line that waits. */
  pendingMinor: number;
  /** When the first waiting line becomes available, or null. */
  nextUnlockAt: Date | null;
}

export interface EarningsRow {
  /** The first day of the group, `YYYY-MM-DD` in UTC. */
  start: string;
  /** The share lines. */
  payments: number;
  /** The CPA lines. */
  goals: number;
  earnedMinor: number;
  refundsMinor: number;
  netMinor: number;
  pendingMinor: number;
  availableMinor: number;
}

const num = (v: unknown): number => Number(v ?? 0);
const at = (d: Date) => sql`${d.toISOString()}::timestamptz`;

export async function balanceOf(db: Db, partnerId: string, now: Date): Promise<Balance> {
  const [row] = await db
    .select({
      available: sql<string>`coalesce(sum(${ledger.amountMinor}) filter (where ${ledger.availableAt} <= ${at(now)}), 0)`,
      pending: sql<string>`coalesce(sum(${ledger.amountMinor}) filter (where ${ledger.availableAt} > ${at(now)}), 0)`,
    })
    .from(ledger)
    .where(eq(ledger.partnerId, partnerId));
  const [next] = await db
    .select({ at: min(ledger.availableAt) })
    .from(ledger)
    .where(and(eq(ledger.partnerId, partnerId), gt(ledger.availableAt, now)));
  return { availableMinor: num(row?.available), pendingMinor: num(row?.pending), nextUnlockAt: next?.at ?? null };
}

/** The earned net of every time, and in `[from, to)` when given. */
export async function earnedOf(db: Db, partnerId: string, range: { from: Date; to: Date } | null): Promise<{ totalMinor: number; inRangeMinor: number }> {
  const earning = and(eq(ledger.partnerId, partnerId), inArray(ledger.kind, [...EARNING_KINDS]));
  const [total] = await db.select({ n: sum(ledger.amountMinor) }).from(ledger).where(earning);
  if (range === null) return { totalMinor: num(total?.n), inRangeMinor: num(total?.n) };
  const [inRange] = await db
    .select({ n: sum(ledger.amountMinor) })
    .from(ledger)
    .where(and(earning, gte(ledger.earnedAt, range.from), lt(ledger.earnedAt, range.to)));
  return { totalMinor: num(total?.n), inRangeMinor: num(inRange?.n) };
}

/** The paid payouts: their sum and the time of the last one. */
export async function withdrawnOf(db: Db, partnerId: string): Promise<{ minor: number; lastAt: Date | null }> {
  const [row] = await db
    .select({ n: sum(payouts.amountMinor), last: sql<Date | null>`max(${payouts.decidedAt})`.mapWith(payouts.decidedAt) })
    .from(payouts)
    .where(and(eq(payouts.partnerId, partnerId), eq(payouts.state, 'paid')));
  return { minor: num(row?.n), lastAt: row?.last ?? null };
}

/**
 * The earnings table: one row per day, week (from Monday) or month in UTC that holds an earning
 * line, newest first. `from` null reads every time.
 */
export async function earningsOf(db: Db, partnerId: string, q: { group: EarningGroup; from: Date | null; to?: Date | null; now: Date }): Promise<EarningsRow[]> {
  if (!EARNING_GROUPS.includes(q.group)) throw new LaunchwrightError('partners.earnings.group', `An earnings group is one of ${EARNING_GROUPS.join(', ')}.`, { context: { group: q.group } });
  const start = sql<string>`to_char(date_trunc('${sql.raw(q.group)}', ${ledger.earnedAt} at time zone 'UTC'), 'YYYY-MM-DD')`;
  const rows = await db
    .select({
      start,
      payments: sql<number>`count(*) filter (where ${ledger.kind} = 'share')`.mapWith(Number),
      goals: sql<number>`count(*) filter (where ${ledger.kind} = 'cpa')`.mapWith(Number),
      earned: sql<string>`coalesce(sum(${ledger.amountMinor}) filter (where ${ledger.kind} <> 'refund'), 0)`,
      refunds: sql<string>`coalesce(sum(${ledger.amountMinor}) filter (where ${ledger.kind} = 'refund'), 0)`,
      pending: sql<string>`coalesce(sum(${ledger.amountMinor}) filter (where ${ledger.availableAt} > ${at(q.now)}), 0)`,
    })
    .from(ledger)
    .where(and(eq(ledger.partnerId, partnerId), inArray(ledger.kind, [...EARNING_KINDS]), q.from === null ? undefined : gte(ledger.earnedAt, q.from), lte(ledger.earnedAt, q.now), q.to ? lt(ledger.earnedAt, q.to) : undefined))
    .groupBy(start)
    .orderBy(sql`1 desc`);
  return rows.map((r) => {
    const net = num(r.earned) + num(r.refunds);
    return { start: r.start, payments: r.payments, goals: r.goals, earnedMinor: num(r.earned), refundsMinor: num(r.refunds), netMinor: net, pendingMinor: num(r.pending), availableMinor: net - num(r.pending) };
  });
}
