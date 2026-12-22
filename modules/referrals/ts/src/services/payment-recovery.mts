// The recovery of lost payment events: it reads the tables of `payments`, finds each payment that
// misses a reward or a reversal, and replays it through the writers of the events. `referrals` takes
// the peer by its shape, so it runs without the `payments` package.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, messageOf, type Token } from '@launchwrighthq/kernel';
import { type Column, type SQL, sql, type Table } from 'drizzle-orm';
import { claims, rewards, sourceReversals } from '../schema.mts';
import type { RewardService } from './rewards.mts';
import { type DisputedPayment, PAYMENT_SOURCE, type RefundedPayment, replayPayment, type SettledPayment } from './share-sources.mts';

/** The name of the recovery task and of its leader lock. */
export const RECOVER_TASK = 'referrals.recover';

/** A settled payment as it is now, with the payloads that its events carried. */
export interface PaymentRecord {
  tenantId: string;
  paymentId: string;
  settledAt: Date;
  settled: SettledPayment;
  /** The refunds, oldest first. */
  refunds: { payload: RefundedPayment }[];
  /** The newest dispute. */
  dispute: { payload: DisputedPayment } | null;
}

/** The members of `@launchwrighthq/payments` that the recovery reads. */
export interface PaymentsPeer {
  payments: Table & Record<'id' | 'tenantId' | 'orderId' | 'amount' | 'currency' | 'received' | 'refunded' | 'providerRef' | 'state' | 'settledAt' | 'dispute', Column>;
  orders: Table & Record<'id' | 'subjectType' | 'subjectId' | 'paidPaymentId', Column>;
  readonly PAYMENTS: Token<PaymentReader>;
}

export interface PaymentReader {
  settledAfter(q: { after?: string | null; from?: Date; to?: Date; limit?: number; where?: SQL }): Promise<{ payments: PaymentRecord[]; next: string | null }>;
}

/** What a replay over pages did. */
export interface Replay<T> {
  done: number;
  failures: { item: T; cause: unknown }[];
}

/** Runs `work` on each item of each page. An item that fails does not stop the others: the caller reports `failures`. */
export async function replayPages<T>(read: (after: string | null) => Promise<{ items: readonly T[]; next: string | null }>, work: (item: T) => Promise<void>): Promise<Replay<T>> {
  const out: Replay<T> = { done: 0, failures: [] };
  let after: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof read>> = await read(after);
    for (const item of page.items) {
      try {
        await work(item);
        out.done += 1;
      } catch (cause) {
        out.failures.push({ item, cause });
      }
    }
    after = page.next;
  } while (after !== null);
  return out;
}

const PAGE = 500;

/** The conditions of a payment that misses a reward, a refund or a dispute, on its row and its order. */
function missing({ payments: p, orders: o }: Pick<PaymentsPeer, 'payments' | 'orders'>, currency: string, from: Date): SQL {
  const id = sql`${p.id}::text`;
  const user = sql`(case when ${o.subjectType} = 'user' and ${o.subjectId} ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then ${o.subjectId}::uuid end)`;
  const rewarded = sql`exists (select 1 from ${rewards} where ${rewards.tenantId} = ${p.tenantId} and ${rewards.sourceKind} = ${PAYMENT_SOURCE} and ${rewards.sourceId} = ${id})`;
  const reversal = sql`from ${sourceReversals} where ${sourceReversals.tenantId} = ${p.tenantId} and ${sourceReversals.sourceKind} = ${PAYMENT_SOURCE} and ${sourceReversals.sourceId} = ${id}`;
  // The rules of `paymentBase`: a trial received 0, and a duplicate is not the payment of its order.
  const earns = sql`(${p.settledAt} >= ${from.toISOString()}::timestamptz and ${p.currency} = ${currency} and ${p.amount} > 0 and ${p.received} is distinct from 0
    and ${p.state} <> 'refunded' and (${p.providerRef} is null or ${o.paidPaymentId} = ${id}))`;
  // The payment of a user link asked the qualifier itself, so its claim had to exist and be free, not
  // confirmed. A partner link had to be confirmed at the payment. `greatest` leaves a null out.
  const claimed = sql`exists (select 1 from ${claims} where ${claims.tenantId} = ${p.tenantId} and ${claims.inviteeId} = ${user} and ${claims.state} = 'confirmed'
    and greatest(${claims.claimedAt}, ${claims.releasedAt}, ${claims.recoverFrom}, case when ${claims.partnerLinkId} is not null then ${claims.settledAt} end) <= ${p.settledAt})`;
  const ref = sql`(${p.dispute}->>'ref')`;
  const held = sql`(${sourceReversals.holds}->>${ref})`;
  const upToDate = sql`exists (select 1 ${reversal} and (${sourceReversals.reversedAt} is not null or (
    ${sourceReversals.refundedMinor} >= least(${p.refunded}, ${p.amount})
    and (${p.dispute} is null or (case ${p.dispute}->>'state' when 'open' then ${held} is not null when 'won' then ${held} is not distinct from 'closed' else false end))
    and not exists (select 1 from jsonb_each_text(${sourceReversals.holds}) as h where h.value = 'open' and h.key is distinct from ${ref})
  )))`;
  return sql`(
    (${earns} and not ${rewarded} and ${claimed} and not exists (select 1 ${reversal} and (${sourceReversals.reversedAt} is not null or ${sourceReversals.checkedAt} is not null)))
    or ((${p.refunded} > 0 or ${p.dispute} is not null) and ${rewarded} and not ${upToDate})
  )`;
}

export interface RecoveryDeps {
  db: Db;
  peer: Pick<PaymentsPeer, 'payments' | 'orders'>;
  reader: () => PaymentReader;
  rewards: () => RewardService;
  clock: Clock;
  /** The currency of the registered `payment` source. */
  currency: string;
  lookbackMs: number;
}

/**
 * Replays the payments that changed in the last `lookbackMs` and miss a reward or a reversal. A
 * payment that settled before the window gets its reversals only. Gives the count of the payments.
 * Throws `referrals.recovery.failed` after the last one when one failed: the next run reads it again.
 */
export async function recoverRewards(deps: RecoveryDeps): Promise<number> {
  const now = deps.clock.now();
  const from = new Date(now - deps.lookbackMs);
  const where = missing(deps.peer, deps.currency, from);
  const { done, failures } = await replayPages<PaymentRecord>(
    async (after) => {
      // `to` takes the changes of this millisecond too.
      const page = await deps.reader().settledAfter({ after, from, to: new Date(now + 1), limit: PAGE, where });
      return { items: page.payments, next: page.next };
    },
    (p) => deps.db.transaction((tx) => replayPayment(tx, deps.rewards(), p, { currency: deps.currency, earn: p.settledAt >= from })),
  );
  const [first] = failures;
  if (first === undefined) return done;
  throw new LaunchwrightError('referrals.recovery.failed', `${failures.length} payments of ${failures.length + done} were not recovered. First: payment ${first.item.paymentId}: ${messageOf(first.cause)}`, {
    cause: first.cause,
    context: { done, payments: failures.map((f) => f.item.paymentId) },
  });
}
