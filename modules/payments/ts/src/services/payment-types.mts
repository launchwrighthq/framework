// The public input and result types of `PaymentService`.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import type { Clock, Logger } from '@launchwrighthq/kernel';
import type { Actor, RbacService } from '@launchwrighthq/rbac';
import type { CheckoutResult, Customer } from '../drivers/payment/contract.mts';
import type { FeatureGrant, OrderRow, PaymentRow, StoredCheckout } from '../schema.mts';
import type { EntitlementService, Subject } from './entitlements.mts';
import type { PaymentManager } from './managers.mts';
import type { Money } from './money.mts';
import type { OrderState, PaymentState } from './transition.mts';

/** What a fee hook reads: the payment that settles now, in the transaction of its settlement. */
export interface PaymentFeeInput {
  tx: Db;
  driver: string;
  payment: PaymentRow;
  /** The price of the payment. */
  amount: Money;
}

/**
 * The fee of a settled payment, in its currency, or null when it is not known. It runs while the
 * payment row is locked, so it makes no network call. An error stops the settlement.
 */
export type PaymentFeeHook = (input: PaymentFeeInput) => Money | null | Promise<Money | null>;

export interface PaymentDeps {
  readonly db: Db;
  readonly drivers: PaymentManager;
  readonly entitlements: EntitlementService;
  readonly rbac?: RbacService;
  readonly audit?: AuditLog;
  readonly log?: Logger;
  /** The fee of a payment that its driver did not name (`PAYMENT_FEE`). */
  readonly fee?: PaymentFeeHook | undefined;
  /** The time source. Default: `systemClock`. The provider binds `CLOCK`. */
  readonly clock?: Clock;
}

export interface RelayOperations {
  detail(tenantId: string, orderId: string): Promise<{ store: string; delivery: string } | undefined>;
  refund(actor: Actor, paymentId: string, amount?: bigint | number, reason?: string, requestId?: string): Promise<{ status: 'succeeded' | 'pending'; payment: PaymentRow }>;
  cancel(actor: Actor, orderId: string, opts: { atPeriodEnd: boolean }): Promise<void>;
}

export interface MerchantIdentity {
  account: string;
  environment: string;
}

export interface CheckoutReservation {
  order: OrderRow;
  payment: PaymentRow;
}

/** Stored provider events (config `payments.events`). */
export interface StoredEventsConfig {
  store: boolean;
  maxAttempts: number;
  /** The wait after each failed attempt. After the end of the list, the last wait repeats. */
  backoffMs: number[];
  batch: number;
}

export interface PaymentServiceConfig {
  /** `lateFillMaxAgeMs` absent: `maxAgeMs`. */
  reconcile: { maxAgeMs: number; lateFillMaxAgeMs?: number; batch: number };
  orderTtlMs: number;
  /** `retry`: the reuse window of an open quote and the cap of new quotes per order per hour. */
  quotes?: { reuseMs: number; perOrderPerHour: number };
  /** Stored provider events (config `payments.events`). */
  events?: StoredEventsConfig;
}

export interface CheckoutRequest {
  subject: Subject;
  /** Default: config `payments.default`. */
  driver?: string;
  /** The price, copied onto the order now. Integer minor units. */
  price: { currency: string; minor: bigint | number };
  title: string;
  description?: string;
  /** What a paid order grants. */
  features?: FeatureGrant[];
  /** A `PayMethod.id` of the driver. */
  method?: string;
  customer?: Customer;
  returnUrls?: { success: string; cancel: string };
  planRef?: string;
  /** Logical offer keys for the payment relay client. The buyer is the subject of the order. */
  offer?: { product: string; plan: string };
  metadata?: Record<string, string>;
  /** `embed` gives a widget in the page, from a driver with `embeddedCheckout`. Default `redirect`. */
  ui?: 'redirect' | 'embed';
  /** The account that sells, for a driver that sells for many (the Telegram bot id of a Stars invoice). */
  seller?: string;
}

export interface SubscribeRequest extends CheckoutRequest {
  /** The days of one period. Telegram Stars takes 30 only. */
  periodDays: number;
}

export interface CheckoutStarted {
  order: OrderRow;
  payment: PaymentRow;
  checkout: CheckoutResult;
}

/** What `retry` gives: the payment attempt, and true when it is an open one given back. */
export interface RetryStarted {
  order: OrderRow;
  payment: PaymentRow;
  /** The stored checkout of the payment. */
  checkout: StoredCheckout;
  reused: boolean;
}

export interface RetryOptions {
  customer?: Customer;
  returnUrls?: { success: string; cancel: string };
  ui?: 'redirect' | 'embed';
}

/** What one pass of `retryEvents` did. */
export interface EventRetrySummary {
  checked: number;
  processed: number;
  waiting: number;
  unmatched: number;
  failed: number;
}

/**
 * What `apply` did with one event.
 * - `settled`, `refunded`, `updated`: the event changed state, and its outbox row is written.
 * - `already`: the state was already there (a replay, or the webhook and the poll both came).
 * - `duplicate`: the event id was seen before.
 * - `unknown`: no payment or order matches.
 * - `underpaid`, `mismatch`: less money than the price, or another store product. Nothing is settled.
 * - `unconfirmed`: the independent proof is not final yet. The poll tries again.
 * - `approved`, `rejected`: the answer to a pre-checkout question. `disputed`: a dispute changed.
 * - `stored`: the event waits for its payment in `payments_events`, and job `payments.events.retry` applies it later.
 * - `ignored`: the event changes nothing here.
 */
export type ApplyOutcome =
  | 'settled'
  | 'refunded'
  | 'updated'
  | 'already'
  | 'duplicate'
  | 'unknown'
  | 'underpaid'
  | 'mismatch'
  | 'unconfirmed'
  | 'approved'
  | 'rejected'
  | 'disputed'
  | 'stored'
  | 'ignored';

export interface ReconcileSummary {
  checked: number;
  changed: number;
  errors: number;
  expiredPayments: number;
  expiredOrders: number;
}

export interface OrderFilter {
  subject?: Subject;
  state?: OrderState;
  limit?: number;
  offset?: number;
}

export interface PaymentFilter {
  state?: PaymentState;
  /** The payment driver, for example `stripe`. */
  driver?: string;
  limit?: number;
  offset?: number;
}

export type { Paged } from '@launchwrighthq/db';
