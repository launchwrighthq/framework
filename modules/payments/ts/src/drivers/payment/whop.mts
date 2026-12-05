// Whop over its REST API v1 with `fetch`: checkout configurations with an inline variant (or a
// variant id), memberships, refunds. The webhook check is Standard Webhooks: `webhook-signature`
// holds `v1,<base64>` entries of HMAC-SHA256 over `<webhook-id>.<webhook-timestamp>.<raw body>`.
// Whop keys the HMAC with the UTF-8 bytes of the whole `ws_` secret, prefix included, so a generic
// Standard Webhooks library (which base64-decodes the key) fails. The check is written here, as
// the Whop SDK helper `unwrapWebhook` does it. Revenue reads `subtotal` before `total`, because an
// exclusive tax sits on top of the price and is not the seller's.
import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { currencyDecimals, type Money, money, toMajor, toMinor } from '../../services/money.mts';
import { type DriverDeps, expectAnswer, type FetchFn, requestJson } from '../../services/provider-http.mts';
import { parseSignatureHeader } from '@launchwrighthq/kernel/crypto';
import { base64Matches, requireFresh } from '../../services/signatures.mts';
import {
  type CancelOptions,
  type CheckoutInput,
  type EmbedCheckout,
  header,
  type PayMethod,
  PAYMENT_SPEC_VERSION,
  type PaymentDriver,
  type PaymentEvent,
  type PaymentEventStatus,
  type PaymentLimits,
  parseJsonBody,
  type RedirectCheckout,
  type RefundRequest,
  type RefundResult,
  signatureError,
  type SubscriptionInput,
  type SubscriptionUpdate,
  type WebhookHeaders,
} from './contract.mts';

export const WHOP_API_URLS = {
  production: 'https://api.whop.com/api/v1',
  sandbox: 'https://sandbox-api.whop.com/api/v1',
} as const;

export const whopPaymentConfig = z.strictObject({
  /** The account API key. */
  apiKey: z.string().min(1),
  /** The webhook secret, `ws_`. */
  webhookSecret: z.string().startsWith('ws_', 'is not a Whop webhook secret (ws_...)'),
  /** The account (company) id, `biz_`. */
  accountId: z.string().min(1),
  /** The product of the inline variants, `prod_`. Absent: Whop picks the account default. */
  productId: z.string().min(1).optional(),
  environment: z.enum(['production', 'sandbox']).default('production'),
  /** Pins the API version (`Api-Version-Date`), for example `2026-11-10-1`. */
  apiVersionDate: z.string().min(1).optional(),
  toleranceSec: z.number().int().positive().default(300),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type WhopPaymentConfig = z.infer<typeof whopPaymentConfig>;

type Json = Record<string, any>;

const MEMBERSHIP_STATES: Record<string, SubscriptionUpdate['state']> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past_due',
  unresolved: 'past_due',
  canceled: 'canceled',
  canceling: 'active',
  expired: 'canceled',
  completed: 'canceled',
};

/** The end of a dispute in the Whop API. Every other dispute status leaves it open. */
const DISPUTE_STATES: Record<string, 'won' | 'lost'> = { won: 'won', lost: 'lost' };

/** Payment `status` in the Whop API: `open` while collection is outstanding, `paid`, `pending`, `void`, `uncollectible`. */
const PAYMENT_STATES: Record<string, PaymentEventStatus> = {
  paid: 'succeeded',
  pending: 'confirming',
  open: 'pending',
  void: 'failed',
  uncollectible: 'failed',
};

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function date(v: unknown): Date | undefined {
  const s = str(v);
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/**
 * A Whop amount: a Money object `{ amount: "10.00", currency: "usd", decimals: 2 }` (API v1
 * document), or a number in major units beside a `currency` field (seen in a sandbox webhook).
 */
export function whopMoney(value: unknown, currency: unknown): Money | undefined {
  if (typeof value === 'object' && value !== null) {
    const v = value as Json;
    const code = str(v.currency);
    if (!code || (typeof v.amount !== 'string' && typeof v.amount !== 'number')) return undefined;
    const decimals = typeof v.decimals === 'number' ? v.decimals : currencyDecimals(code);
    return money(code, toMinor(v.amount, decimals));
  }
  const code = str(currency);
  if (!code || (typeof value !== 'number' && typeof value !== 'string')) return undefined;
  return money(code, toMinor(value, currencyDecimals(code)));
}

/** Minor units as the number in major units that Whop's price fields take. */
function major(amount: Money): number {
  return Number(toMajor(amount.minor, currencyDecimals(amount.currency)));
}

export class WhopPaymentDriver extends BaseDriver implements PaymentDriver {
  readonly limits: PaymentLimits = {};
  private readonly cfg: WhopPaymentConfig;
  private readonly fetchFn: FetchFn;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, deps: DriverDeps = {}) {
    super('whop', PAYMENT_SPEC_VERSION, ['hostedCheckout', 'embeddedCheckout', 'subscriptions', 'refunds', 'webhooks']);
    this.cfg = whopPaymentConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
    const clock = deps.clock ?? systemClock;
    this.now = () => clock.date();
  }

  async listMethods(): Promise<PayMethod[]> {
    return [{ id: 'whop', label: 'Whop checkout', kind: 'card' }];
  }

  async createCheckout(input: CheckoutInput): Promise<RedirectCheckout | EmbedCheckout> {
    return this.checkout(input, 'checkout.create', { billing_type: 'one_time', initial_price: major(input.amount) });
  }

  async createSubscription(input: SubscriptionInput): Promise<RedirectCheckout | EmbedCheckout> {
    return this.checkout(input, 'subscription.create', {
      billing_type: 'renewal',
      initial_price: 0,
      renewal_price: major(input.amount),
      billing_period: input.periodDays,
    });
  }

  async cancelSubscription(ref: string, { atPeriodEnd }: CancelOptions): Promise<void> {
    await this.call('POST', `/memberships/${encodeURIComponent(ref)}/cancel`, 'subscription.cancel', { cancel_at_period_end: atPeriodEnd });
  }

  /** `customerRef` is a membership id (`mem_`). Whop gives each membership its own manage URL. */
  async customerPortalUrl(customerRef: string): Promise<string> {
    const membership = await this.call('GET', `/memberships/${encodeURIComponent(customerRef)}`, 'portal.read');
    const url = str(membership.manage_url);
    expectAnswer(url !== undefined, this.name, 'portal.read', 'manage_url');
    return url as string;
  }

  /** The refund id arrives later in `refund.created`, so the answer is `pending`. */
  async refund(input: RefundRequest): Promise<RefundResult> {
    const paymentId = input.chargeRef ?? (await this.latestPayment(input.providerRef))?.id;
    if (!str(paymentId)) {
      throw new LaunchwrightError('payments.refund.unpaid', `Whop checkout ${input.providerRef} has no payment to refund.`, { context: { driver: this.name } });
    }
    await this.call('POST', `/payments/${encodeURIComponent(paymentId as string)}/refund`, 'refund.create', input.amount ? { partial_amount: major(input.amount) } : {}, input.idempotencyKey);
    return { status: 'pending', ...(input.amount ? { amount: input.amount } : {}) };
  }

  async verifyWebhook(raw: Uint8Array, headers: WebhookHeaders): Promise<PaymentEvent | null> {
    const id = header(headers, 'webhook-id');
    const timestamp = header(headers, 'webhook-timestamp');
    const signatures = header(headers, 'webhook-signature');
    if (!id || !timestamp || !signatures) throw signatureError(this.name, 'a webhook-id, webhook-timestamp or webhook-signature header is missing');
    if (!/^\d+$/.test(timestamp)) throw signatureError(this.name, 'webhook-timestamp is not Unix seconds');
    const parts = [`${id}.${timestamp}.`, raw];
    const v1 = parseSignatureHeader(signatures).get('v1') ?? [];
    if (!v1.some((sig) => base64Matches(this.cfg.webhookSecret, parts, sig))) throw signatureError(this.name, 'no v1 signature matches the body');
    requireFresh(this.name, timestamp, this.now(), this.cfg.toleranceSec, 'webhook-timestamp is outside the tolerance');
    const body = parseJsonBody(this.name, raw);
    // Each retry keeps the same webhook-id, so it is the event id.
    return this.mapEvent(body, id);
  }

  /**
   * The checkout configuration names its variant. The newest payment of that variant is the
   * payment of the checkout, because each checkout gets its own inline variant.
   */
  async fetchStatus(providerRef: string): Promise<PaymentEvent> {
    const payment = await this.latestPayment(providerRef);
    if (!payment) return { providerRef, status: 'pending', occurredAt: this.now(), raw: null };
    return { ...this.paymentEvent(payment, PAYMENT_STATES[String(payment.status)] ?? 'pending'), providerRef, raw: payment };
  }

  /** A Whop webhook body in one shape, or null for an event type this driver does not read. */
  mapEvent(body: Json, eventId: string): PaymentEvent | null {
    const data = (body.data ?? {}) as Json;
    const base = { eventId, occurredAt: date(body.timestamp) ?? this.now(), raw: body };
    switch (body.type) {
      case 'payment.succeeded':
        return { ...this.paymentEvent(data, 'succeeded'), ...base };
      case 'payment.pending':
        return { ...this.paymentEvent(data, 'confirming'), ...base };
      case 'payment.failed':
        return { ...this.paymentEvent(data, 'failed'), ...base };
      case 'refund.created':
      case 'refund.updated': {
        if (data.status !== 'succeeded') return null;
        const ref = str(data.id);
        const amount = whopMoney(data.amount, data.currency ?? data.payment?.currency);
        const chargeRef = str(data.payment?.id);
        if (!ref || !amount) return null;
        const orderId = str(data.payment?.metadata?.order_id);
        return { ...base, status: 'refunded', refund: { ref, amount }, ...(chargeRef ? { chargeRef } : {}), ...(orderId ? { orderId } : {}) };
      }
      case 'dispute.created':
      case 'dispute.updated': {
        const ref = str(data.id);
        const chargeRef = str(data.payment?.id) ?? str(data.payment_id);
        const state = body.type === 'dispute.created' ? 'open' : DISPUTE_STATES[String(data.status)];
        if (!ref || !chargeRef || !state) return null;
        return { ...base, status: 'disputed', chargeRef, dispute: { ref, state } };
      }
      case 'membership.activated':
      case 'membership.updated': {
        const ref = str(data.id);
        const state = MEMBERSHIP_STATES[String(data.status)];
        if (!ref || !state) return null;
        const periodEnd = date(data.current_period_end) ?? date(data.renewal_period_end);
        const planRef = str(data.variant_id) ?? str(data.plan?.id);
        const orderId = str(data.metadata?.order_id);
        const providerRef = str(data.checkout_configuration_id);
        return {
          ...base,
          ...(orderId ? { orderId } : {}),
          ...(providerRef ? { providerRef } : {}),
          subscription: {
            ref,
            state,
            ...(periodEnd ? { periodEnd } : {}),
            ...(planRef ? { planRef } : {}),
            ...(typeof data.cancel_at_period_end === 'boolean' ? { cancelAtPeriodEnd: data.cancel_at_period_end } : {}),
          },
        };
      }
      default:
        return null;
    }
  }

  /**
   * A Whop payment. The first payment names the checkout configuration, so it settles the order. A
   * renewal names none: a paid one is a renewal charge of its membership (a new payment row), a
   * failed one a subscription update. The amount is `subtotal`, else `total`.
   */
  private paymentEvent(data: Json, status: PaymentEventStatus): Omit<PaymentEvent, 'raw'> {
    const providerRef = str(data.checkout_configuration_id);
    const chargeRef = str(data.id);
    const orderId = str(data.metadata?.order_id);
    const membership = str(data.membership_id) ?? str(data.membership?.id);
    const amount = whopMoney(data.subtotal ?? data.total, data.currency);
    const renewal = providerRef === undefined && membership !== undefined;
    if (renewal) {
      if (status === 'succeeded' && chargeRef) {
        return { chargeRef, status, renewal: true, ...(amount ? { amount } : {}), subscription: { ref: membership as string, state: 'active' }, occurredAt: date(data.paid_at) ?? this.now() };
      }
      const state: SubscriptionUpdate['state'] | undefined = status === 'failed' ? 'past_due' : undefined;
      return { ...(chargeRef ? { chargeRef } : {}), ...(state ? { subscription: { ref: membership as string, state } } : {}), occurredAt: this.now() };
    }
    return {
      ...(providerRef ? { providerRef } : {}),
      ...(chargeRef ? { chargeRef } : {}),
      ...(orderId ? { orderId } : {}),
      status,
      ...(amount ? { amount } : {}),
      ...(membership && status === 'succeeded' ? { subscription: { ref: membership, state: 'active' as const } } : {}),
      occurredAt: date(data.paid_at) ?? this.now(),
    };
  }

  private async checkout(input: CheckoutInput, operation: string, price: Json): Promise<RedirectCheckout | EmbedCheckout> {
    const body: Json = {
      account_id: this.cfg.accountId,
      mode: 'payment',
      metadata: { ...input.metadata, order_id: input.orderId },
      ...(input.returnUrls ? { redirect_url: input.returnUrls.success } : {}),
      ...(input.planRef
        ? { variant_id: input.planRef }
        : {
            variant: {
              account_id: this.cfg.accountId,
              ...(this.cfg.productId ? { product_id: this.cfg.productId } : {}),
              currency: input.amount.currency.toLowerCase(),
              title: input.title.slice(0, 30),
              ...(input.description ? { description: input.description } : {}),
              visibility: 'hidden',
              force_create_new_plan: true,
              ...price,
            },
          }),
    };
    const configuration = await this.call('POST', '/checkout_configurations', operation, body, input.idempotencyKey);
    const providerRef = str(configuration.id);
    // The embed widget loads the configuration by id, from the same Whop environment.
    if (input.ui === 'embed') {
      expectAnswer(providerRef !== undefined, this.name, operation, 'id');
      return { kind: 'embed', providerRef: providerRef as string, params: { checkoutConfigurationId: providerRef as string, environment: this.cfg.environment } };
    }
    const url = str(configuration.purchase_url);
    expectAnswer(providerRef !== undefined && url !== undefined, this.name, operation, 'id or purchase_url');
    return { kind: 'redirect', providerRef: providerRef as string, url: url as string };
  }

  private async latestPayment(checkoutId: string): Promise<Json | undefined> {
    const configuration = await this.call('GET', `/checkout_configurations/${encodeURIComponent(checkoutId)}`, 'checkout.read');
    const variantId = str(configuration.variant?.id);
    if (!variantId) return undefined;
    const query = new URLSearchParams({ account_id: this.cfg.accountId, variant_id: variantId, first: '10' });
    const page = await this.call('GET', `/payments?${query.toString()}`, 'payments.list');
    const list = Array.isArray(page.data) ? (page.data as Json[]) : [];
    return list.find((p) => p.status === 'paid') ?? list[0];
  }

  private call(method: 'GET' | 'POST', path: string, operation: string, body?: Json, idempotencyKey?: string): Promise<Json> {
    return requestJson<Json>(this.fetchFn, {
      driver: this.name,
      operation,
      method,
      url: `${WHOP_API_URLS[this.cfg.environment]}${path}`,
      headers: {
        authorization: `Bearer ${this.cfg.apiKey}`,
        ...(this.cfg.apiVersionDate ? { 'api-version-date': this.cfg.apiVersionDate } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      timeoutMs: this.cfg.timeoutMs,
    });
  }
}
