// The `payment` driver kind. Each driver owns its webhook check, because the
// providers differ. The framework owns orders, settlement, entitlements and the outbox.
import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Money } from '../../services/money.mts';

/** The version of the `payment` driver kind's interface. A breaking change bumps it. */
export const PAYMENT_SPEC_VERSION = '1';

/**
 * The capabilities of a payment driver.
 * - `hostedCheckout`: `createCheckout` gives a redirect URL (Stripe Checkout, Whop, a Stars invoice link).
 * - `depositAddress`: `createCheckout` gives an address and an exact amount (Relay).
 * - `subscriptions`: `createSubscription` and `cancelSubscription`.
 * - `refunds`: `refund`.
 * - `webhooks`: the provider calls `/payments/webhooks/<driver>`.
 * - `needsPolling`: a webhook is a hint only, so the reconcile job reads `fetchStatus` (Relay).
 * - `embeddedCheckout`: `createCheckout` with `ui: 'embed'` gives the parameters of a widget in the page (Stripe, Whop).
 * - `storePurchase`: the buyer pays in a mobile app store. `createCheckout` gives the product id and the
 *   account token for the app, and `verifyPurchase` reads the purchase from the store (App Store, Google Play).
 */
export const PAYMENT_CAPABILITIES = ['hostedCheckout', 'depositAddress', 'subscriptions', 'refunds', 'webhooks', 'needsPolling', 'embeddedCheckout', 'storePurchase'] as const;
export type PaymentCapability = (typeof PAYMENT_CAPABILITIES)[number];

/** Limits that a driver declares. The service checks them before it calls the driver. */
export interface PaymentLimits {
  /** The currencies that the driver takes. Absent: any. */
  readonly currencies?: readonly string[];
  /** The subscription periods in days that the driver can sell. Absent: any. */
  readonly subscriptionPeriodDays?: readonly number[];
  /** The largest price of one subscription period. */
  readonly maxSubscriptionAmount?: Money;
}

/** A way to pay that a driver offers now (a card, an asset on a chain, Stars). */
export interface PayMethod {
  /** Stable id. `createCheckout` takes it as `method`. */
  id: string;
  label: string;
  kind: 'card' | 'crypto' | 'stars' | 'wallet' | 'other';
  /** For a crypto method: the chain and the token address (the zero address for a native coin). */
  chainId?: number;
  asset?: string;
}

export interface Customer {
  /** The provider's customer id, when the project has one. */
  id?: string;
  email?: string;
  locale?: string;
  country?: string;
}

/** One payment attempt for one order. */
export interface CheckoutInput {
  /** Logical offer and buyer of a remote checkout. No merchant identifiers. */
  offer?: { product: string; plan: string; buyer: string; title: string };
  orderId: string;
  /** The payment id. A driver sends it as the idempotency key, so a retry gives the same checkout. */
  idempotencyKey: string;
  amount: Money;
  /** The product name that the provider shows. */
  title: string;
  description?: string;
  /** A `PayMethod.id` of `listMethods()`. */
  method?: string;
  customer: Customer;
  returnUrls?: { success: string; cancel: string };
  /** A price or plan that exists at the provider. The driver uses it instead of an inline price. A store driver needs it: the product id. */
  planRef?: string;
  metadata?: Record<string, string>;
  /** `embed` asks a driver with `embeddedCheckout` for a widget in the page. Default `redirect`. */
  ui?: 'redirect' | 'embed';
  /** The account that sells, when a driver sells for many (the Telegram bot id of a Stars invoice). */
  seller?: string;
}

/** A subscription checkout: the first payment and the period of each next one. */
export interface SubscriptionInput extends CheckoutInput {
  periodDays: number;
}

export interface RedirectCheckout {
  kind: 'redirect';
  providerRef: string;
  url: string;
  expiresAt?: Date;
}

export interface DepositCheckout {
  kind: 'deposit';
  providerRef: string;
  address: string;
  chainId: number;
  /** The token address, or the zero address for a native coin. */
  asset: string;
  /** What the payer must send, in the asset's smallest unit, as a decimal string. */
  exactAmount: string;
  /** An EIP-681 URI for a QR code or a wallet link. */
  paymentUri: string;
  expiresAt: Date;
  /** The provider's id of the quote, for a trace at the provider. Never a lookup key. */
  quoteRequestId?: string;
}

/** A checkout that the page mounts as a widget of the provider (Stripe embedded Checkout, the Whop embed). */
export interface EmbedCheckout {
  kind: 'embed';
  providerRef: string;
  /** What the widget needs, for example `clientSecret` or `checkoutConfigurationId`. No server secret. */
  params: Record<string, string>;
  expiresAt?: Date;
}

/**
 * A purchase that the app makes in a store. The app buys `productId` and sets `accountToken` as the
 * App Store `appAccountToken` or the Play `obfuscatedAccountId`, so the store names the payment.
 */
export interface StoreCheckout {
  kind: 'store';
  providerRef: string;
  productId: string;
  accountToken: string;
}

export type CheckoutResult = RedirectCheckout | DepositCheckout | EmbedCheckout | StoreCheckout;

/** What the app posts after a store purchase: the store's handle on it. */
export interface StorePurchase {
  /** The payment that the purchase pays: the `providerRef` of the store checkout. */
  providerRef: string;
  productId: string;
  /** The App Store signed transaction (JWS), or the Play purchase token. */
  token: string;
}

/** The payment states that a provider event can report. */
export const PAYMENT_EVENT_STATUSES = ['pending', 'confirming', 'succeeded', 'failed', 'refunded', 'refund_failed', 'expired', 'disputed'] as const;
export type PaymentEventStatus = (typeof PAYMENT_EVENT_STATUSES)[number];

export interface SubscriptionUpdate {
  /** The provider's subscription id (Stripe `sub_`, Whop `mem_`, Stars `<user id>:<charge id>`). */
  ref: string;
  planRef?: string;
  state: 'active' | 'trialing' | 'past_due' | 'canceled';
  /** The end of the paid period, when the provider says it. */
  periodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
}

/**
 * A verified provider event in one shape. `status` is absent for an event that changes no payment,
 * for example a subscription renewal or a membership update.
 */
export interface PaymentEvent {
  /** The original consumer payment ID in a signed relay delivery. */
  paymentId?: string;
  /** The provider's event id. The webhook route drops a second delivery of it. */
  eventId?: string;
  /** The ref that `createCheckout` gave (session, checkout configuration, deposit address, invoice payload). */
  providerRef?: string;
  /** The provider's charge id (payment intent, `pay_`, Relay request, `<user id>:<charge id>`). */
  chargeRef?: string;
  /** The order id from the provider metadata. */
  orderId?: string;
  status?: PaymentEventStatus;
  amount?: Money;
  /** What the provider keeps of a succeeded payment, in the currency of the payment. Absent: the provider does not say it here. */
  fee?: Money;
  /**
   * The product of a store purchase, as the store verified it. A store sells at its own price in
   * the buyer's currency, so a store payment settles on this product, not on `amount`.
   */
  productId?: string;
  /** A free-trial period of a store subscription: the store charged nothing, and the payment settles at 0. */
  trial?: boolean;
  /** The event only says that something changed. The service reads `fetchStatus` before it acts. */
  hint?: boolean;
  /** One refund. The service applies a refund ref once. */
  refund?: { ref: string; amount: Money };
  /**
   * A charge of a subscription after its first payment. The service writes a new payment row for
   * `chargeRef` on the order of `subscription.ref`, and does not settle the first payment again.
   */
  renewal?: boolean;
  /** A dispute (chargeback) of the payment of `chargeRef`: `open` moves it to `disputed`, `won` back, `lost` to `refunded`. */
  dispute?: { ref: string; state: 'open' | 'won' | 'lost' };
  subscription?: SubscriptionUpdate | undefined;
  /** The fill transactions of a crypto payment, for `verifySettlement`. */
  chain?: { chainId: number; txHashes: string[] };
  /**
   * A question that the provider asks before it charges (Telegram `pre_checkout_query`). The
   * service answers it within the provider's deadline.
   */
  precheck?: { approve(): Promise<void>; reject(reason: string): Promise<void> };
  occurredAt: Date;
  raw: unknown;
}

/** Independent proof of a settlement (Relay: ERC-20 transfers to the treasury on chain). */
export interface SettlementProof {
  /** What arrived, in the currency of the payment. */
  received: Money;
  /** A stable id of the evidence, for example the fill transaction hashes. Two payments never consume one proof twice. */
  proof: string;
  /**
   * What each piece of the evidence carried, for example one entry per fill transaction with ref
   * `<chain id>:<hash>`. Credit is taken and locked per ref. Absent: one piece, `proof` with `received`.
   */
  parts?: Array<{ ref: string; received: Money }>;
}

export interface RefundRequest {
  paymentId?: string;
  reason?: string;
  providerRef: string;
  chargeRef?: string | null;
  /** The account that sold the payment (`CheckoutInput.seller`). */
  seller?: string | null;
  /** A partial refund. Absent: the rest of the payment. */
  amount?: Money;
  idempotencyKey: string;
}

export interface RefundResult {
  status: 'succeeded' | 'pending';
  /** The provider's refund id, when the answer has one. A pending refund arrives later as a webhook. */
  ref?: string;
  amount?: Money;
}

/** Request headers with lower case names. */
export type WebhookHeaders = Readonly<Record<string, string>>;

/** How a subscription stops: at the end of the paid period, or at once. `seller` is the seller of its first payment. */
export interface CancelOptions {
  paymentId?: string;
  atPeriodEnd: boolean;
  seller?: string | null;
}

export interface PaymentDriver extends Driver {
  readonly limits: PaymentLimits;
  /** The methods that the driver can take now. */
  listMethods(ctx?: { country?: string; currency?: string }): Promise<PayMethod[]>;
  /** One payment attempt for one order. The same `idempotencyKey` gives the same checkout. */
  createCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  /**
   * Checks the raw body and the headers with the driver's own rule, then gives the event in one
   * shape, or null for an event that the driver ignores. A failed check throws
   * `payments.webhook.signature`. A body that passes the check but is not the expected JSON throws
   * `payments.webhook.invalid`.
   */
  verifyWebhook(raw: Uint8Array, headers: WebhookHeaders): Promise<PaymentEvent | null>;
  /**
   * Reads the truth from the provider (poll, reconcile, a hint follow-up). `known` holds what the
   * payment row knows: the charge ref and the seller.
   */
  fetchStatus(providerRef: string, known?: { chargeRef?: string | null; seller?: string | null }): Promise<PaymentEvent>;
  /** Independent proof that the money arrived. Null while the evidence is not final. */
  verifySettlement?(event: PaymentEvent, expected: Money): Promise<SettlementProof | null>;
  refund?(input: RefundRequest): Promise<RefundResult>;
  createSubscription?(input: SubscriptionInput): Promise<RedirectCheckout | EmbedCheckout | StoreCheckout>;
  cancelSubscription?(ref: string, opts: CancelOptions): Promise<void>;
  /**
   * A store driver reads the purchase that the app posted from the store itself. It gives a
   * `succeeded` event for `purchase.providerRef`, or throws `payments.purchase.unverified` when the
   * store does not hold it for this app, this product and this payment.
   */
  verifyPurchase?(purchase: StorePurchase): Promise<PaymentEvent>;
  customerPortalUrl?(customerRef: string, returnUrl: string): Promise<string>;
}

/** The error of a failed webhook check. The reason never holds a secret. */
export function signatureError(driver: string, reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('payments.webhook.signature', `The ${driver} webhook failed its check: ${reason}.`, { cause, context: { driver, reason } });
}

/** The error of a signed body that is not the expected JSON. */
export function invalidWebhook(driver: string, reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('payments.webhook.invalid', `The ${driver} webhook body is invalid: ${reason}.`, { cause, context: { driver, reason } });
}

/** The value of a header, or '' when it is absent. */
export function header(headers: WebhookHeaders, name: string): string {
  return (headers[name.toLowerCase()] ?? '').trim();
}

/** Parses a signed body as a JSON object. Throws `payments.webhook.invalid`. */
export function parseJsonBody(driver: string, raw: Uint8Array): Record<string, any> {
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(raw).toString('utf8'));
  } catch (cause) {
    throw invalidWebhook(driver, 'the body is not JSON', cause);
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw invalidWebhook(driver, 'the body is not a JSON object');
  return body as Record<string, any>;
}

/**
 * Checks a price against the driver's limits. Throws `payments.limit` with the limit named.
 * A subscription passes `periodDays`.
 */
export function checkLimits(driver: PaymentDriver, amount: Money, periodDays?: number): void {
  const { currencies, subscriptionPeriodDays, maxSubscriptionAmount } = driver.limits;
  const fail = (limit: string, message: string): never => {
    throw new LaunchwrightError('payments.limit', `Driver "${driver.name}" refuses this price: ${message}`, { context: { driver: driver.name, limit } });
  };
  if (amount.minor <= 0n) fail('amount', 'the amount must be above zero.');
  if (currencies && !currencies.includes(amount.currency)) fail('currencies', `it takes ${currencies.join(', ')}, not ${amount.currency}.`);
  if (periodDays === undefined) return;
  if (subscriptionPeriodDays && !subscriptionPeriodDays.includes(periodDays)) {
    fail('subscriptionPeriodDays', `a subscription period is ${subscriptionPeriodDays.join(' or ')} days, not ${periodDays}.`);
  }
  if (maxSubscriptionAmount && (amount.currency !== maxSubscriptionAmount.currency || amount.minor > maxSubscriptionAmount.minor)) {
    fail('maxSubscriptionAmount', `a subscription costs at most ${maxSubscriptionAmount.minor} ${maxSubscriptionAmount.currency} per period.`);
  }
}
