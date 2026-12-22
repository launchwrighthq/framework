// The payment feed: the payments that miss a ledger line or a fact, read from the tables of
// `payments`. The recovery of the ledger and of the facts replays each one through the same writers
// as the events. `partners` takes the peer by its shape, so it runs without the `payments` package.
import { replayPages } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { type Column, type SQL, sql, type Table } from 'drizzle-orm';
import { facts, ledger, links, partners, paymentDisputes, termsHistory, unearned } from '../schema.mts';
import type { DisputedLike, RefundedLike, SettledLike } from './facts-hooks.mts';

/** A settled payment with the payloads that its events carried. */
export interface RecordedPayment {
  tenantId: string;
  paymentId: string;
  settledAt: Date;
  settled: SettledLike;
  /** The refunds, oldest first. */
  refunds: { at: Date; payload: RefundedLike }[];
  /** The newest dispute. */
  dispute: { at: Date; payload: DisputedLike } | null;
}

export interface MissingQuery {
  /** What the payments miss: a line, a refund line or a dispute of the ledger, or a paid or refunded fact. */
  of: 'ledger' | 'facts';
  /** The window of the last change of a payment. A payment that settled before `from` gets no new share and no new paid fact. */
  from: Date;
  to: Date;
  /** `next` of the page before, or null for the first page. */
  after: string | null;
}

/** The payments that the recovery reads. `paymentFeed` gives it from the tables of `payments`. */
export interface PaymentFeed {
  /** One page of the payments of partner users that miss something. */
  missing(q: MissingQuery): Promise<{ payments: RecordedPayment[]; next: string | null }>;
  /** A settled payment as it is now, or null. */
  payment(tenantId: string, paymentId: string): Promise<RecordedPayment | null>;
}

/** The payments that one page of the feed holds. */
export const FEED_PAGE = 500;

/** The members of `@launchwrighthq/payments` that the feed reads. */
export interface PaymentTables {
  payments: Table & Record<'id' | 'tenantId' | 'orderId' | 'amount' | 'currency' | 'fee' | 'received' | 'refunded' | 'providerRef' | 'state' | 'settledAt' | 'dispute', Column>;
  orders: Table & Record<'id' | 'subjectType' | 'subjectId' | 'paidPaymentId', Column>;
}

export interface SettledReader {
  settledAfter(q: { after?: string | null; from?: Date; to?: Date; limit?: number; where?: SQL }): Promise<{ payments: RecordedPayment[]; next: string | null }>;
}

const at = (d: Date): SQL => sql`${d.toISOString()}::timestamptz`;

/** The conditions of a payment that misses something, on one row of `payments` and its order. */
function missingConditions({ payments: p, orders: o }: PaymentTables, from: Date): Record<MissingQuery['of'], SQL> {
  const id = sql`${p.id}::text`;
  const user = sql`(case when ${o.subjectType} = 'user' and ${o.subjectId} ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then ${o.subjectId}::uuid end)`;
  // The rules of `settled` events that earn nothing: a trial received 0, and a duplicate is not the payment of its order.
  const earns = sql`(${p.settledAt} >= ${at(from)} and ${p.amount} > 0 and ${p.received} is distinct from 0 and (${p.providerRef} is null or ${o.paidPaymentId} = ${id}))`;
  // `greatest` leaves a null out. A merge sets `recover_from`: no row says which of its two accounts made an earlier payment.
  const claimed = (more: SQL = sql`true`): SQL => sql`exists (select 1 from ${claims}
    join ${links} on ${links.id} = ${claims.partnerLinkId}
    join ${partners} on ${partners.id} = ${links.partnerId} and ${partners.status} <> 'removed'
    where ${claims.tenantId} = ${p.tenantId} and ${claims.inviteeId} = ${user} and ${claims.state} <> 'rejected'
      and greatest(${claims.claimedAt}, ${claims.recoverFrom}) <= ${p.settledAt} and ${more})`;
  // The terms in force at the settlement give a share, and in one currency the share is one minor unit or more.
  const shares = sql`exists (select 1 from (
      select ${termsHistory.payoutModel} as model, ${termsHistory.shareBp} as bp from ${termsHistory}
      where ${termsHistory.tenantId} = ${p.tenantId} and ${termsHistory.partnerId} = ${partners.id} and ${termsHistory.effectiveFrom} <= ${p.settledAt}
      order by ${termsHistory.effectiveFrom} desc, ${termsHistory.id} desc limit 1
    ) as terms where terms.model = 'share' and (${partners.currency} <> ${p.currency} or (${p.amount} - coalesce(${p.fee}, 0))::numeric * terms.bp >= 10000))`;
  const lineOf = (kind: 'share' | 'refund'): SQL => sql`from ${ledger} where ${ledger.tenantId} = ${p.tenantId} and ${ledger.paymentId} = ${id} and ${ledger.kind} = ${kind}`;
  const waitingOf = sql`from ${unearned} where ${unearned.tenantId} = ${p.tenantId} and ${unearned.paymentId} = ${id}`;
  const known = sql`(exists (select 1 ${lineOf('share')}) or exists (select 1 ${waitingOf}))`;
  const disputeOf = sql`from ${paymentDisputes} where ${paymentDisputes.tenantId} = ${p.tenantId} and ${paymentDisputes.paymentId} = ${id}`;
  const sameDispute = sql`${paymentDisputes.disputeRef} = ${p.dispute}->>'ref' and ${paymentDisputes.state} = ${p.dispute}->>'state'`;
  const taken = sql`least(${p.refunded}, ${p.amount})`;
  const paidFact = sql`exists (select 1 from ${facts} where ${facts.tenantId} = ${p.tenantId} and ${facts.kind} = 'user.paid' and ${facts.subject} = ${id})`;
  const refundedFact = sql`exists (select 1 from ${facts} where ${facts.tenantId} = ${p.tenantId} and ${facts.userId} = ${user} and ${facts.kind} = 'user.refunded' and ${facts.subject} = ${id})`;
  return {
    ledger: sql`(
      (${earns} and not ${known} and ${claimed(shares)})
      or (select div(${ledger.amountMinor}::numeric * ${taken}, ${p.amount}) ${lineOf('share')}) + (select coalesce(sum(${ledger.amountMinor}), 0) ${lineOf('refund')}) > 0
      or exists (select 1 ${waitingOf} and ${unearned.state} = 'waiting' and ${unearned.refundedMinor} < ${taken})
      or (${p.dispute} is not null and ${known} and not exists (select 1 ${disputeOf} and ${sameDispute}))
      or exists (select 1 ${disputeOf} and ${paymentDisputes.state} = 'open' and (${sameDispute}) is not true)
    )`,
    facts: sql`((${earns} and not ${paidFact} and ${claimed()}) or (${p.state} = 'refunded' and ${paidFact} and not ${refundedFact}))`,
  };
}

/** The feed on `PaymentService.settledAfter` and the tables of `payments`. */
export function paymentFeed(tables: PaymentTables, reader: () => SettledReader): PaymentFeed {
  return {
    missing: (q) => reader().settledAfter({ after: q.after, from: q.from, to: q.to, limit: FEED_PAGE, where: missingConditions(tables, q.from)[q.of] }),
    async payment(tenantId, paymentId) {
      const page = await reader().settledAfter({ limit: 1, where: sql`${tables.payments.tenantId} = ${tenantId} and ${tables.payments.id} = ${paymentId}` });
      return page.payments[0] ?? null;
    },
  };
}

/**
 * Runs the parts of a job in order, also after a part that failed, and gives their counts. Then it
 * throws what failed: the one error, or one `partners.recovery.failed` that names each.
 */
export async function runParts(...parts: Array<() => Promise<number>>): Promise<number[]> {
  const counts: number[] = [];
  const failures: unknown[] = [];
  for (const part of parts) {
    const [out] = await Promise.allSettled([part()]);
    if (out.status === 'fulfilled') counts.push(out.value);
    else failures.push(out.reason);
  }
  if (failures.length === 0) return counts;
  if (failures.length === 1) throw failures[0];
  throw new LaunchwrightError('partners.recovery.failed', failures.map(messageOf).join('; '), { cause: new AggregateError(failures) });
}

/**
 * Runs `work` on each payment that misses something. A payment that fails does not stop the others.
 * Gives the count of the payments that passed. Throws `partners.recovery.failed` at the end when one
 * failed: the interval runner logs it, and the next run reads the payment again.
 */
export async function recoverMissing(feed: PaymentFeed, q: Omit<MissingQuery, 'after'>, work: (p: RecordedPayment) => Promise<void>): Promise<number> {
  const { done, failures } = await replayPages<RecordedPayment>(async (after) => {
    const page = await feed.missing({ ...q, after });
    return { items: page.payments, next: page.next };
  }, work);
  const [first] = failures;
  if (first === undefined) return done;
  throw new LaunchwrightError('partners.recovery.failed', `${failures.length} payments of ${failures.length + done} were not recovered (${q.of}). First: payment ${first.item.paymentId}: ${messageOf(first.cause)}`, {
    cause: first.cause,
    context: { of: q.of, done, payments: failures.map((f) => f.item.paymentId) },
  });
}
