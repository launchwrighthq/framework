// The read of settled payments after a cursor, for a consumer that writes what a lost event missed.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, eq, gte, isNotNull, lt, type SQL, sql } from 'drizzle-orm';
import type { PaymentDisputedPayload, PaymentRefundedPayload, PaymentSettledPayload } from '../events.mts';
import { type OrderRow, orders, type PaymentRow, payments, type RefundEntry } from '../schema.mts';
import { disputedPayload, refundedPayload, settledPayload } from './payment-payloads.mts';

/** The page size of `settledAfter` by default. */
export const SETTLED_PAGE = 500;
/** The largest page of `settledAfter`. */
export const SETTLED_PAGE_MAX = 5_000;

export interface SettledQuery {
  /** `next` of the page before. Absent: from the start of the window. */
  after?: string | null;
  /**
   * The window of the last change of a payment: `from` included, `to` left out. A change commits
   * after its time stamp, so a caller that keeps the cursor sets `to` some minutes back.
   */
  from?: Date;
  to?: Date;
  limit?: number;
  /**
   * One more condition on the exported tables `payments` and `orders`, such as `not exists` over a
   * table of the caller, so that a page holds only the payments that miss something.
   */
  where?: SQL;
}

/** A settled payment with the payloads that its events carried. */
export interface SettledPayment {
  tenantId: string;
  paymentId: string;
  settledAt: Date;
  /** The last change of the payment: a settlement, a refund or a dispute. */
  changedAt: Date;
  /** `reversed` is true when the whole payment is taken back now. */
  settled: PaymentSettledPayload;
  /** The refunds, oldest first. */
  refunds: Array<{ at: Date; payload: PaymentRefundedPayload }>;
  /** The newest dispute. A lost one took the rest of the payment and has no entry in `refunds`. */
  dispute: { at: Date; payload: PaymentDisputedPayload } | null;
}

export interface SettledPage {
  payments: SettledPayment[];
  /** The cursor after the last payment of the page, or null after the last page. */
  next: string | null;
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)~([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
/** Every microsecond of the column, which a `Date` cuts off. */
const changedText = sql<string>`to_char(${payments.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * One page of the settled payments of every tenant, the refunded and disputed ones included, by
 * their last change. A payment that changes later comes again, so a consumer writes on its own key.
 */
export async function settledAfter(db: Db, query: SettledQuery = {}): Promise<SettledPage> {
  const limit = Math.min(Math.max(1, query.limit ?? SETTLED_PAGE), SETTLED_PAGE_MAX);
  const rows = await db
    .select({ payment: payments, order: orders, changed: changedText })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(
      and(
        isNotNull(payments.settledAt),
        query.from === undefined ? undefined : gte(payments.updatedAt, query.from),
        query.to === undefined ? undefined : lt(payments.updatedAt, query.to),
        query.after ? afterCursor(query.after) : undefined,
        query.where,
      ),
    )
    .orderBy(asc(payments.updatedAt), asc(payments.id))
    .limit(limit);
  const last = rows.at(-1);
  return {
    payments: rows.map((r) => settledPayment(r.order, r.payment)),
    next: last === undefined || rows.length < limit ? null : `${last.changed}~${last.payment.id}`,
  };
}

function afterCursor(cursor: string): SQL {
  const [, at, id] = CURSOR.exec(cursor) ?? [];
  if (at === undefined || id === undefined) throw new LaunchwrightError('payments.cursor.invalid', 'The cursor is not one that settledAfter gave.', { context: { cursor } });
  return sql`(${payments.updatedAt}, ${payments.id}) > (${at}::timestamptz, ${id}::uuid)`;
}

function settledPayment(order: OrderRow, payment: PaymentRow): SettledPayment {
  return {
    tenantId: payment.tenantId,
    paymentId: payment.id,
    settledAt: payment.settledAt as Date,
    changedAt: payment.updatedAt,
    settled: settledPayload(order, payment, {
      duplicate: payment.providerRef !== null && order.paidPaymentId !== payment.id,
      // A trial is the one settlement that receives 0.
      trial: payment.received === 0n,
      reversed: payment.state === 'refunded',
    }),
    refunds: refundsOf(payment).map((entry) => ({ at: new Date(entry.at), payload: refundedPayload(order, payment, entry) })),
    dispute: payment.dispute === null ? null : { at: new Date(payment.dispute.at), payload: disputedPayload(order, payment, payment.dispute) },
  };
}

/** The refund log. What was refunded before its first entry becomes one entry under the first stored ref. */
function refundsOf(payment: PaymentRow): RefundEntry[] {
  const first = payment.refundLog[0];
  const unlogged = first !== undefined ? BigInt(first.total) - BigInt(first.minor) : payment.dispute?.state === 'lost' ? 0n : payment.refunded;
  if (unlogged <= 0n) return payment.refundLog;
  const minor = unlogged.toString();
  return [{ ref: payment.refunds[0] ?? `${payment.id}:earlier`, minor, total: minor, at: first?.at ?? payment.updatedAt.toISOString() }, ...payment.refundLog];
}
