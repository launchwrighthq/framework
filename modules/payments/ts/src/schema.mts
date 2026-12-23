// The tables of `payments`. Money is a bigint of minor units with its
// currency beside it. `state` changes only through the guarded `transition()` of the service.
import { col, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { bigint, check, date, index, numeric, primaryKey, uniqueIndex } from 'drizzle-orm/pg-core';

/** An amount in minor units, read as a `bigint`. Token base units of 18 decimals need more than 2^53. */
const amount = () => bigint({ mode: 'bigint' });

/**
 * One feature that a paid order grants. `days` absent: the grant does not end (one-time orders).
 * A one-time grant with `days` starts at the end of the running grant of the subject and feature.
 */
export interface FeatureGrant {
  feature: string;
  days?: number;
}

/** The checkout of a payment as the client shows it: a redirect URL or a deposit address. */
export type StoredCheckout =
  | { kind: 'redirect'; url: string }
  | { kind: 'deposit'; address: string; chainId: number; asset: string; exactAmount: string; paymentUri: string; quoteRequestId?: string }
  | { kind: 'embed'; params: Record<string, string> }
  | { kind: 'store'; productId: string; accountToken: string };

/** One applied refund of a payment: its provider ref, its amount, and the refunded total after it. Amounts are decimal strings of minor units. */
export interface RefundEntry {
  ref: string;
  minor: string;
  total: string;
  /** ISO 8601. */
  at: string;
}

/** The newest dispute of a payment. `won` can stand before its `open` event came. */
export interface DisputeEntry {
  ref: string;
  state: 'open' | 'won' | 'lost';
  /** ISO 8601. */
  at: string;
}

/**
 * One order: what a subject buys, at the price copied at order time. `state` is `pending`,
 * `paid`, `expired`, `canceled` or `refunded`.
 */
export const orders = table(
  'payments',
  'orders',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** `user` or `org`. */
    subjectType: col.text(),
    subjectId: col.text(),
    state: col.text().default('pending'),
    /** `payment` (one time) or `subscription`. */
    mode: col.text().default('payment'),
    /** The payment driver, for example `stripe`. */
    driver: col.text(),
    amount: amount().notNull(),
    currency: col.currency(),
    title: col.text(),
    features: col.json<FeatureGrant[]>().default(sql`'[]'::jsonb`),
    /** Null for a one-time order or a calendar period that the provider supplies. */
    periodDays: col.integer().nullable(),
    planRef: col.text().nullable(),
    /** The provider's subscription id, once an event names it. */
    subscriptionRef: col.text().nullable(),
    /** `active`, `trialing`, `past_due` or `canceled`. */
    subscriptionState: col.text().nullable(),
    subscriptionUpdatedAt: col.timestamp().nullable(),
    subscriptionPeriodEnd: col.timestamp().nullable(),
    paidPaymentId: col.text().nullable(),
    metadata: col.json<Record<string, string>>().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    paidAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.subjectType, t.subjectId), index().on(t.driver, t.subscriptionRef), index().on(t.state, t.createdAt)],
);

/**
 * One payment attempt of an order at one driver. `state` is `created`, `pending`, `confirming`,
 * `succeeded`, `failed`, `expired`, `disputed`, `partially_refunded` or `refunded`. The unique key
 * `(driver, provider_ref)` makes settlement idempotent. A renewal row has no provider ref: its
 * charge ref names it.
 */
export const payments = table(
  'payments',
  'payments',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    orderId: col.ref(() => orders.id, { onDelete: 'cascade' }),
    driver: col.text(),
    providerRef: col.text().nullable(),
    chargeRef: col.text().nullable(),
    state: col.text().default('created'),
    amount: amount().notNull(),
    currency: col.currency(),
    /** What arrived, in minor units of `currency`. */
    received: amount(),
    /** What the provider keeps of the payment, in minor units of `currency`. Null: nobody named a fee. */
    fee: amount(),
    refunded: amount().notNull().default(sql`0`),
    /** The provider refund ids already applied. */
    refunds: col.json<string[]>().default(sql`'[]'::jsonb`),
    /** The applied refunds with their amounts, oldest first. A row can hold a ref in `refunds` that this list lacks. */
    refundLog: col.json<RefundEntry[]>().default(sql`'[]'::jsonb`),
    dispute: col.json<DisputeEntry>().nullable(),
    checkout: col.json<StoredCheckout>().nullable(),
    /** The `PayMethod.id` of the checkout. `retry` reuses an open quote of the same method. */
    method: col.text().nullable(),
    /** The account that sold the payment (the Telegram bot id of a Stars invoice). Refunds and cancels go through it. */
    seller: col.text().nullable(),
    /** The on-chain evidence that `verifySettlement` gave. One proof pays one payment. */
    proof: col.text().nullable(),
    expiresAt: col.timestamp().nullable(),
    settledAt: col.timestamp().nullable(),
    lastError: col.text().nullable(),
    /** The last time the reconcile pass read the status of this payment. It leaves `updated_at` as it is. */
    checkedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.driver, t.providerRef),
    index().on(t.driver, t.chargeRef),
    index().on(t.driver, t.state, t.createdAt),
    index().on(t.driver, t.state, t.updatedAt),
    index().on(t.orderId),
    index().on(t.proof),
    index('payments_payments_settled_change').on(t.updatedAt, t.id).where(sql`settled_at is not null`),
  ],
);

/**
 * What one settled payment took from one piece of on-chain evidence, for example one fill
 * transaction (`<chain id>:<transaction hash>`). A later payment that names the same evidence gets
 * only the rest of it.
 */
export const credits = table(
  'payments',
  'credits',
  {
    id: col.id(),
    driver: col.text(),
    ref: col.text(),
    paymentId: col.ref(() => payments.id, { onDelete: 'cascade' }),
    /** In minor units of `currency`. */
    amount: amount().notNull(),
    currency: col.currency(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.driver, t.ref, t.paymentId), index().on(t.paymentId)],
);

/**
 * One entitlement: a subject (user or org) holds a feature from `valid_from` until `valid_until`
 * (null: no end), unless `revoked_at` is set. `source` is `order`, `subscription` or `manual`;
 * `source_ref` is the order id for the first two.
 */
export const entitlements = table(
  'payments',
  'entitlements',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    subjectType: col.text(),
    subjectId: col.text(),
    feature: col.text(),
    source: col.text().default('manual'),
    sourceRef: col.text().nullable(),
    validFrom: col.timestamp().default(sql`now()`),
    validUntil: col.timestamp().nullable(),
    revokedAt: col.timestamp().nullable(),
    /** Facts of the product. */
    metadata: col.json<Record<string, unknown>>().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [index().on(t.tenantId, t.subjectType, t.subjectId, t.feature), index().on(t.source, t.sourceRef)],
);

/**
 * One provider event, stored after its check when `events.store` is on. `state` is `received`,
 * `processed`, `retry` (it waits for its payment), `unmatched` or `failed`. `event` is the event in
 * one shape (`eventJson`), so a retry needs no second signature check.
 */
export const providerEvents = table(
  'payments',
  'events',
  {
    id: col.id(),
    driver: col.text(),
    eventId: col.text(),
    state: col.text().default('received'),
    event: col.json<Record<string, unknown>>(),
    outcome: col.text().nullable(),
    attempts: col.integer().default(0),
    nextAt: col.timestamp().nullable(),
    lastError: col.text().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    processedAt: col.timestamp().nullable(),
  },
  (t) => [uniqueIndex().on(t.driver, t.eventId), index().on(t.state, t.nextAt)],
);

/**
 * A tombstone: a refund or a dispute that came before its payment. The payment still settles when
 * it arrives, but it grants nothing, and the stored reversal event then moves it on.
 */
export const reversals = table(
  'payments',
  'reversals',
  {
    id: col.id(),
    driver: col.text(),
    /** The charge ref, else the provider ref, that the reversal names. */
    ref: col.text(),
    /** `refund` or `dispute`. */
    kind: col.text(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.driver, t.ref)],
);

/**
 * One exchange rate per currency and UTC day against USD, shared by every tenant. `value` keeps
 * every digit the source sent: units per USD when `quoted` is `per_usd`, USD per unit when it is
 * `usd_per_unit`. A later write of the same day replaces the row.
 */
export const fxRates = table(
  'payments',
  'fx_rates',
  {
    currency: col.text(),
    day: date({ mode: 'string' }).notNull(),
    value: numeric().notNull(),
    quoted: col.text(),
    /** The fx driver that gave the rate. */
    source: col.text(),
    fetchedAt: col.timestamp(),
  },
  (t) => [primaryKey({ columns: [t.currency, t.day] })],
);

/** The merchant behind an alias cannot change when a project rotates credentials. */
export const merchantPins = table(
  'payments',
  'merchant_pins',
  {
    driver: col.text(),
    provider: col.text(),
    account: col.text(),
    environment: col.text(),
    usage: col.text(),
    createdAt: col.createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.driver] }),
    uniqueIndex().on(t.provider, t.environment, t.account),
    check('payments_merchant_environment', sql`environment in ('sandbox', 'production')`),
  ],
);

/** Unlinked historical attempts retain their original state and request key. */
export const merchantQuarantine = table(
  'payments',
  'merchant_quarantine',
  {
    paymentId: col.ref(() => payments.id, { onDelete: 'cascade' }),
    reason: col.text(),
    createdAt: col.createdAt(),
  },
  (t) => [primaryKey({ columns: [t.paymentId] })],
);

/** Keep a result after the provider write releases its balance reservation. */
export const refundRequests = table(
  'payments',
  'refund_requests',
  {
    operationId: col.text(),
    paymentId: col.ref(() => payments.id, { onDelete: 'cascade' }),
    digest: col.text(),
    status: col.text().default('pending'),
    createdAt: col.createdAt(),
  },
  (t) => [primaryKey({ columns: [t.operationId] }), index().on(t.paymentId)],
);

/** An outstanding provider write prevents another request until the first result is known. */
export const writeClaims = table(
  'payments',
  'write_claims',
  {
    paymentId: col.ref(() => payments.id, { onDelete: 'cascade' }),
    kind: col.text(),
    operationId: col.text(),
    amount: amount(),
    reference: col.text().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [primaryKey({ columns: [t.paymentId, t.kind] }), uniqueIndex().on(t.operationId)],
);

/** The tables of the module, in creation order. */
export const paymentsTables = [orders, payments, credits, entitlements, providerEvents, reversals, fxRates, merchantPins, merchantQuarantine, refundRequests, writeClaims];

export type OrderRow = typeof orders.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type CreditRow = typeof credits.$inferSelect;
export type EntitlementRow = typeof entitlements.$inferSelect;
export type ProviderEventRow = typeof providerEvents.$inferSelect;
export type FxRateRow = typeof fxRates.$inferSelect;
