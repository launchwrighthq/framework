// The events of `payments`. Each one is an outbox row, written in the transaction of the state
// change. The settled, refunded and disputed events of one payment share an ordering key, so the relay
// delivers them in the order of the changes. Listen with `outbox.on(paymentSettled, handler)` of `@launchwrighthq/queue`.
import { defineEvent } from '@launchwrighthq/kernel';
import type { MoneyJson } from './services/money.mts';

export interface EventSubject {
  type: 'user' | 'org';
  id: string;
}

export interface PaymentSettledPayload {
  orderId: string;
  paymentId: string;
  driver: string;
  providerRef: string | null;
  amount: MoneyJson;
  /** What the provider keeps of `amount`, from the driver or the fee hook. Null: nobody named a fee. */
  fee: MoneyJson | null;
  subject: EventSubject;
  mode: 'payment' | 'subscription';
  /** True when the order was paid before by another payment. The console flags it for a refund. */
  duplicate: boolean;
  /** True for a renewal charge of a subscription: a new payment row on a paid order. */
  renewal: boolean;
  /** True for the free trial of a store subscription. `amount` is then 0. */
  trial: boolean;
  /** True when a refund of the whole payment or a lost dispute came before the settlement. Its own event follows. */
  reversed: boolean;
}

export interface PaymentRefundedPayload {
  orderId: string;
  paymentId: string;
  driver: string;
  refundRef: string;
  amount: MoneyJson;
  /** What all refunds of the payment took so far, this one included. */
  refundedTotal: MoneyJson;
  /** The price of the payment: the refunded part is `refundedTotal / paymentAmount`. */
  paymentAmount: MoneyJson;
  /** True when the whole payment is refunded. The order is then `refunded` and its entitlements end. */
  full: boolean;
  subject: EventSubject;
}

export interface SubscriptionUpdatedPayload {
  orderId: string;
  driver: string;
  subscriptionRef: string | null;
  state: 'active' | 'trialing' | 'past_due' | 'canceled';
  periodEnd: string | null;
  subject: EventSubject;
}

export interface PaymentDisputedPayload {
  orderId: string;
  paymentId: string;
  driver: string;
  disputeRef: string;
  /** `open`: the payment is `disputed`. `won`: it is paid again. `lost`: it is `refunded` and the order's entitlements end. */
  state: 'open' | 'won' | 'lost';
  /** What the payment gave back so far. The whole price after `lost`. */
  refundedTotal: MoneyJson;
  /** The price of the payment. */
  paymentAmount: MoneyJson;
  subject: EventSubject;
}

export interface CheckoutStartedPayload {
  orderId: string;
  paymentId: string;
  driver: string;
  amount: MoneyJson;
  subject: EventSubject;
  mode: 'payment' | 'subscription';
}

/** A user started the checkout of a new order: one event per order. */
export const checkoutStarted = defineEvent<CheckoutStartedPayload>('payments.checkout_started');
export const paymentSettled = defineEvent<PaymentSettledPayload>('payments.settled');
export const paymentDisputed = defineEvent<PaymentDisputedPayload>('payments.disputed');
export const paymentRefunded = defineEvent<PaymentRefundedPayload>('payments.refunded');
export const subscriptionUpdated = defineEvent<SubscriptionUpdatedPayload>('payments.subscription_updated');
