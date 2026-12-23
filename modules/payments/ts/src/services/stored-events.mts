// A provider event as JSON for the `payments_events` table, and back. The stored form keeps what
// `apply` reads: the refs, the status, the amounts as decimal strings and the dates as ISO text.
// A pre-checkout question is never stored, because the provider waits for its answer.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { PAYMENT_EVENT_STATUSES, type PaymentEvent, type PaymentEventStatus } from '../drivers/payment/contract.mts';
import { type Money, money } from './money.mts';

interface MoneyText {
  currency: string;
  minor: string;
}

function moneyText(m: Money): MoneyText {
  return { currency: m.currency, minor: m.minor.toString() };
}

function moneyOf(m: MoneyText): Money {
  return money(m.currency, BigInt(m.minor));
}

/** The JSON form of an event. Throws `payments.event.precheck` for a pre-checkout question. */
export function eventJson(event: PaymentEvent): Record<string, unknown> {
  if (event.precheck) throw new LaunchwrightError('payments.event.precheck', 'A pre-checkout question is answered at once and never stored.');
  const sub = event.subscription;
  return {
    ...(event.eventId !== undefined ? { eventId: event.eventId } : {}),
    ...(event.paymentId !== undefined ? { paymentId: event.paymentId } : {}),
    ...(event.providerRef !== undefined ? { providerRef: event.providerRef } : {}),
    ...(event.chargeRef !== undefined ? { chargeRef: event.chargeRef } : {}),
    ...(event.orderId !== undefined ? { orderId: event.orderId } : {}),
    ...(event.status !== undefined ? { status: event.status } : {}),
    ...(event.amount ? { amount: moneyText(event.amount) } : {}),
    ...(event.fee ? { fee: moneyText(event.fee) } : {}),
    ...(event.productId !== undefined ? { productId: event.productId } : {}),
    ...(event.trial ? { trial: true } : {}),
    ...(event.hint ? { hint: true } : {}),
    ...(event.refund ? { refund: { ref: event.refund.ref, amount: moneyText(event.refund.amount) } } : {}),
    ...(event.renewal ? { renewal: true } : {}),
    ...(event.dispute ? { dispute: event.dispute } : {}),
    ...(sub ? { subscription: { ...sub, ...(sub.periodEnd ? { periodEnd: sub.periodEnd.toISOString() } : {}) } } : {}),
    ...(event.chain ? { chain: event.chain } : {}),
    occurredAt: event.occurredAt.toISOString(),
  };
}

/** The event of a stored row. `raw` is the stored JSON itself. */
export function eventFromJson(json: Record<string, any>): PaymentEvent {
  const status = json.status as PaymentEventStatus | undefined;
  if (status !== undefined && !PAYMENT_EVENT_STATUSES.includes(status)) {
    throw new LaunchwrightError('payments.event.invalid', `A stored event has the unknown status "${String(status)}".`, { context: { status } });
  }
  const sub = json.subscription as Record<string, any> | undefined;
  return {
    ...(json.eventId !== undefined ? { eventId: String(json.eventId) } : {}),
    ...(json.paymentId !== undefined ? { paymentId: String(json.paymentId) } : {}),
    ...(json.providerRef !== undefined ? { providerRef: String(json.providerRef) } : {}),
    ...(json.chargeRef !== undefined ? { chargeRef: String(json.chargeRef) } : {}),
    ...(json.orderId !== undefined ? { orderId: String(json.orderId) } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(json.amount ? { amount: moneyOf(json.amount as MoneyText) } : {}),
    ...(json.fee ? { fee: moneyOf(json.fee as MoneyText) } : {}),
    ...(json.productId !== undefined ? { productId: String(json.productId) } : {}),
    ...(json.trial ? { trial: true } : {}),
    ...(json.hint ? { hint: true } : {}),
    ...(json.refund ? { refund: { ref: String(json.refund.ref), amount: moneyOf(json.refund.amount as MoneyText) } } : {}),
    ...(json.renewal ? { renewal: true } : {}),
    ...(json.dispute ? { dispute: json.dispute as NonNullable<PaymentEvent['dispute']> } : {}),
    ...(sub
      ? {
          subscription: {
            ref: String(sub.ref),
            state: sub.state,
            ...(sub.planRef ? { planRef: String(sub.planRef) } : {}),
            ...(sub.periodEnd ? { periodEnd: new Date(String(sub.periodEnd)) } : {}),
            ...(typeof sub.cancelAtPeriodEnd === 'boolean' ? { cancelAtPeriodEnd: sub.cancelAtPeriodEnd } : {}),
          },
        }
      : {}),
    ...(json.chain ? { chain: json.chain as NonNullable<PaymentEvent['chain']> } : {}),
    occurredAt: new Date(String(json.occurredAt)),
    raw: json,
  };
}
