// The payloads of the payment events, built from the rows. The settlement writes them to the
// outbox, and `settledAfter` gives them again for a consumer that missed an event.
import type { Db } from '@launchwrighthq/db';
import type { EventDef } from '@launchwrighthq/kernel';
import { writeOutbox } from '@launchwrighthq/queue';
import type { EventSubject, PaymentDisputedPayload, PaymentRefundedPayload, PaymentSettledPayload } from '../events.mts';
import type { DisputeEntry, OrderRow, PaymentRow, RefundEntry } from '../schema.mts';
import { type MoneyJson, moneyJson } from './money.mts';

const subjectJson = (order: OrderRow): EventSubject => ({ type: order.subjectType as EventSubject['type'], id: order.subjectId });
const inCurrencyOf = (payment: PaymentRow, minor: bigint | string): MoneyJson => moneyJson({ currency: payment.currency, minor: BigInt(minor) });

/** The `payments.settled` payload. A payment without a provider ref is a renewal charge. */
export function settledPayload(order: OrderRow, payment: PaymentRow, marks: { duplicate: boolean; trial: boolean; reversed: boolean }): PaymentSettledPayload {
  return {
    orderId: order.id,
    paymentId: payment.id,
    driver: payment.driver,
    providerRef: payment.providerRef,
    amount: inCurrencyOf(payment, marks.trial ? 0n : payment.amount),
    fee: payment.fee === null ? null : inCurrencyOf(payment, payment.fee),
    subject: subjectJson(order),
    mode: order.mode as PaymentSettledPayload['mode'],
    duplicate: marks.duplicate,
    renewal: payment.providerRef === null,
    trial: marks.trial,
    reversed: marks.reversed,
  };
}

/** The `payments.refunded` payload of one applied refund. */
export function refundedPayload(order: OrderRow, payment: PaymentRow, refund: RefundEntry): PaymentRefundedPayload {
  return {
    orderId: order.id,
    paymentId: payment.id,
    driver: payment.driver,
    refundRef: refund.ref,
    amount: inCurrencyOf(payment, refund.minor),
    refundedTotal: inCurrencyOf(payment, refund.total),
    paymentAmount: inCurrencyOf(payment, payment.amount),
    full: BigInt(refund.total) >= payment.amount,
    subject: subjectJson(order),
  };
}

/** The `payments.disputed` payload of a dispute change. */
export function disputedPayload(order: OrderRow, payment: PaymentRow, dispute: DisputeEntry): PaymentDisputedPayload {
  return {
    orderId: order.id,
    paymentId: payment.id,
    driver: payment.driver,
    disputeRef: dispute.ref,
    state: dispute.state,
    refundedTotal: inCurrencyOf(payment, payment.refunded),
    paymentAmount: inCurrencyOf(payment, payment.amount),
    subject: subjectJson(order),
  };
}

/** Writes one event of a payment. The key makes the relay deliver the events of one payment in order. */
export async function writePaymentEvent<P>(tx: Db, event: EventDef<P>, payment: PaymentRow, payload: P): Promise<void> {
  await writeOutbox(tx, { name: event.name, tenantId: payment.tenantId, payload, orderingKey: `payment:${payment.id}` });
}
