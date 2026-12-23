// Stripe over its REST API with `fetch`: Checkout Sessions, Subscriptions, Refunds, the Billing
// portal. The webhook check: `Stripe-Signature: t=<t>,v1=<hex>` is HMAC-SHA256 of `<t>.<raw body>`
// with the `whsec_` secret, within the tolerance (docs.stripe.com/webhooks/signature).
import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { money } from '../../services/money.mts';
import { stripeSubscriptionCharge } from '../../services/stripe-invoices.mts';
import { type DriverDeps, expectAnswer, type FetchFn, formEncode, requestJson } from '../../services/provider-http.mts';
import { hexMatches, requireFresh, timedSignatures } from '../../services/signatures.mts';
import {
  type CancelOptions,
  type CheckoutInput,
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

export const stripePaymentConfig = z.strictObject({
  /** The secret API key, `sk_live_` or `sk_test_`. */
  secretKey: z.string().min(1),
  accountId: z.string().min(1).optional(),
  environment: z.enum(['sandbox', 'production']).optional(),
  /** The webhook endpoint secret, `whsec_`. */
  webhookSecret: z.string().min(1),
  previousWebhook: z.strictObject({ secret: z.string().min(1), expires: z.iso.datetime() }).optional(),
  /** The pinned API version, sent as `Stripe-Version`. */
  apiVersion: z.string().min(1).default('2026-10-28.endive'),
  apiUrl: z.literal('https://api.stripe.com').default('https://api.stripe.com'),
  toleranceSec: z.number().int().positive().default(300),
  timeoutMs: z.number().int().positive().default(15_000),
  /** The methods that `listMethods` gives. Stripe Checkout picks the real ones per buyer. */
  methods: z
    .array(z.strictObject({ id: z.string().min(1), label: z.string().min(1) }))
    .default([{ id: 'card', label: 'Card' }]),
});
export type StripePaymentConfig = z.infer<typeof stripePaymentConfig>;

type Json = Record<string, any>;

const SUBSCRIPTION_STATES: Record<string, SubscriptionUpdate['state']> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past_due',
  unpaid: 'past_due',
  canceled: 'canceled',
  incomplete_expired: 'canceled',
};

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function at(seconds: unknown): Date | undefined {
  return typeof seconds === 'number' ? new Date(seconds * 1000) : undefined;
}

/** The id of an expandable field: the string itself, or `id` of the expanded object. */
function idOf(v: unknown): string | undefined {
  return str(v) ?? (typeof v === 'object' && v !== null ? str((v as Json).id) : undefined);
}

export class StripePaymentDriver extends BaseDriver implements PaymentDriver {
  readonly limits: PaymentLimits = {};
  private readonly cfg: StripePaymentConfig;
  private readonly fetchFn: FetchFn;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, deps: DriverDeps = {}) {
    super('stripe', PAYMENT_SPEC_VERSION, ['hostedCheckout', 'subscriptions', 'refunds', 'webhooks']);
    this.cfg = stripePaymentConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
    const clock = deps.clock ?? systemClock;
    this.now = () => clock.date();
  }

  async listMethods(): Promise<PayMethod[]> {
    return this.cfg.methods.map((m) => ({ id: m.id, label: m.label, kind: 'card' as const }));
  }

  async merchantIdentity(): Promise<{ account: string; environment: 'sandbox' | 'production' }> {
    const account = await this.call('GET', '/v1/account', 'account.read');
    expectAnswer(!!str(account.id) && (!this.cfg.accountId || account.id === this.cfg.accountId), this.name, 'account.read', 'matching account');
    const balance = await this.call('GET', '/v1/balance', 'balance.read');
    const environment = balance.livemode ? 'production' : 'sandbox';
    expectAnswer(typeof balance.livemode === 'boolean' && (!this.cfg.environment || environment === this.cfg.environment), this.name, 'balance.read', 'matching mode');
    return { account: account.id, environment };
  }

  async readResource(kind: 'products' | 'prices' | 'checkout/sessions' | 'payment_intents' | 'subscriptions', id: string): Promise<Json> {
    const expand = kind === 'checkout/sessions' ? '?expand[]=line_items' : '';
    const value = await this.call('GET', `/v1/${kind}/${encodeURIComponent(id)}${expand}`, `${kind}.read`);
    expectAnswer(value.id === id, this.name, `${kind}.read`, 'matching resource');
    return value;
  }

  async writeCatalogue(kind: 'products' | 'prices', fields: Json, key: string, id?: string): Promise<string> {
    const path = id ? `/v1/${kind}/${encodeURIComponent(id)}` : `/v1/${kind}`;
    const result = await this.call('POST', path, `${kind}.write`, fields, key);
    expectAnswer(!!str(result.id) && (!id || id === result.id), this.name, `${kind}.write`, 'resource id');
    return result.id;
  }

  async cataloguePage(cursor?: string, kind: 'products' | 'prices' = 'prices') {
    const query = new URLSearchParams({ active: 'true', limit: '100' });
    if (cursor) query.set('starting_after', cursor);
    const page = await this.call('GET', '/v1/' + kind + '?' + query.toString(), kind + '.list');
    expectAnswer(Array.isArray(page.data) && typeof page.has_more === 'boolean', this.name, kind + '.list', 'catalogue page');
    const next = page.has_more ? str(page.data.at(-1)?.id) : undefined;
    expectAnswer(!page.has_more || !!next, this.name, kind + '.list', 'page cursor');
    return { items: page.data as Json[], next };
  }

  async createCheckout(input: CheckoutInput): Promise<RedirectCheckout> {
    const session = await this.call('POST', '/v1/checkout/sessions', 'checkout.create', {
      mode: 'payment',
      ...this.sessionFields(input),
      payment_intent_data: { metadata: { ...input.metadata, order_id: input.orderId } },
    }, input.idempotencyKey);
    return this.redirectOf(session);
  }

  async createSubscription(input: SubscriptionInput): Promise<RedirectCheckout> {
    const session = await this.call('POST', '/v1/checkout/sessions', 'subscription.create', {
      mode: 'subscription',
      ...this.sessionFields(input, { interval: 'day', interval_count: input.periodDays }),
      subscription_data: { metadata: { ...input.metadata, order_id: input.orderId } },
    }, input.idempotencyKey);
    return this.redirectOf(session);
  }

  async cancelSubscription(ref: string, { atPeriodEnd }: CancelOptions): Promise<void> {
    const path = `/v1/subscriptions/${encodeURIComponent(ref)}`;
    if (atPeriodEnd) await this.call('POST', path, 'subscription.cancel', { cancel_at_period_end: true });
    else await this.call('DELETE', path, 'subscription.cancel');
  }

  async customerPortalUrl(customerRef: string, returnUrl: string): Promise<string> {
    const portal = await this.call('POST', '/v1/billing_portal/sessions', 'portal.create', { customer: customerRef, return_url: returnUrl });
    const url = str(portal.url);
    expectAnswer(url !== undefined, this.name, 'portal.create', 'url');
    return url as string;
  }

  async refund(input: RefundRequest): Promise<RefundResult> {
    let intent = input.chargeRef ?? undefined;
    if (!intent) {
      const event = await this.fetchStatus(input.providerRef);
      if (event.status === 'succeeded') intent = event.chargeRef;
    }
    if (!intent) {
      throw new LaunchwrightError('payments.refund.unpaid', `Stripe session ${input.providerRef} has no payment intent to refund.`, { context: { driver: this.name } });
    }
    const refund = await this.call(
      'POST',
      '/v1/refunds',
      'refund.create',
      { payment_intent: intent, ...(input.amount ? { amount: input.amount.minor.toString() } : {}), metadata: { provider_ref: input.providerRef } },
      input.idempotencyKey,
    );
    if (refund.status === 'failed' || refund.status === 'canceled') {
      throw new LaunchwrightError('payments.refund.rejected', 'Stripe declined this refund.');
    }
    const ref = str(refund.id);
    const amount = typeof refund.amount === 'number' && str(refund.currency) ? money(refund.currency, refund.amount) : undefined;
    return { status: refund.status === 'succeeded' ? 'succeeded' : 'pending', ...(ref ? { ref } : {}), ...(amount ? { amount } : {}) };
  }

  verifyReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): PaymentEvent | null {
    const value = header(headers, 'stripe-signature');
    if (value === '') throw signatureError(this.name, 'header Stripe-Signature is missing');
    const { t, v1 } = timedSignatures(value);
    if (!/^\d+$/.test(t) || v1.length === 0) throw signatureError(this.name, 'header Stripe-Signature has no t or v1');
    const received = verifiedAt ?? this.now();
    const previous = this.cfg.previousWebhook;
    const keys = [this.cfg.webhookSecret];
    if (previous && Date.parse(previous.expires) > +received) keys.push(previous.secret);
    if (!keys.some(key => v1.some(sig => hexMatches(key, [`${t}.`, raw], sig)))) throw signatureError(this.name, 'no v1 signature matches the body');
    requireFresh(this.name, t, received, this.cfg.toleranceSec, 'the timestamp is outside the tolerance');
    const event = parseJsonBody(this.name, raw);
    if (event.api_version && event.api_version !== this.cfg.apiVersion) throw signatureError(this.name, 'unsupported API version');
    if (this.cfg.accountId && event.account && event.account !== this.cfg.accountId) throw signatureError(this.name, 'account mismatch');
    if (this.cfg.environment && event.livemode !== (this.cfg.environment === 'production')) throw signatureError(this.name, 'environment mismatch');
    if (event.data?.object?.livemode !== undefined && event.livemode !== event.data.object.livemode) throw signatureError(this.name, 'mode mismatch');
    return this.mapEvent(event);
  }

  async verifyWebhook(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<PaymentEvent | null> {
    const event = this.verifyReceipt(raw, headers, verifiedAt);
    if (!event) return null;
    const body = event.raw as Json;
    return this.resolveCharge(event, body.data.object, body.type);
  }

  private async resolveCharge(event: PaymentEvent, object: Json, type: string): Promise<PaymentEvent> {
    const read = (path: string) => this.call('GET', path, 'invoice.read');
    if (type === 'invoice.paid') return stripeSubscriptionCharge(read, event, object);
    if (type.startsWith('checkout.session.') && event.status === 'succeeded' && (object.mode === 'subscription' || event.subscription)) {
      return stripeSubscriptionCharge(read, event, object.invoice, object);
    }
    if (type.startsWith('checkout.session.') && event.status === 'succeeded') {
      expectAnswer(!!event.providerRef && !!event.chargeRef && !!event.amount && event.amount.minor > 0n, this.name, 'checkout.read', 'paid checkout with payment intent');
    }
    return event;
  }

  async fetchStatus(providerRef: string): Promise<PaymentEvent> {
    const session = await this.session(providerRef);
    expectAnswer(session.id === providerRef, this.name, 'checkout.read', 'matching session id');
    return this.resolveCharge({ ...this.sessionEvent(session, this.sessionStatus(session)), raw: session }, session, 'checkout.session.read');
  }

  /** A Stripe event in one shape, or null for an event type this driver does not read. */
  mapEvent(event: Json): PaymentEvent | null {
    const object = (event.data?.object ?? {}) as Json;
    const base = { eventId: str(event.id) as string, occurredAt: at(event.created) ?? this.now(), raw: event };
    switch (event.type) {
      case 'invoice.paid':
        return object.billing_reason === 'subscription_create' || object.billing_reason === 'subscription_cycle' ? base : null;
      case 'charge.dispute.created':
      case 'charge.dispute.closed': {
        const chargeRef = idOf(object.payment_intent) ?? idOf(object.charge?.payment_intent);
        const ref = str(object.id);
        const state = event.type === 'charge.dispute.created' ? 'open' : object.status;
        if (!chargeRef || !ref || !['open', 'won', 'lost'].includes(state)) return null;
        return { ...base, status: 'disputed', chargeRef, dispute: { ref, state } };
      }
      case 'checkout.session.completed':
        return { ...this.sessionEvent(object, this.sessionStatus(object)), ...base };
      case 'checkout.session.async_payment_succeeded':
        return { ...this.sessionEvent(object, object.payment_status === 'paid' ? 'succeeded' : 'confirming'), ...base };
      case 'checkout.session.async_payment_failed':
        return { ...this.sessionEvent(object, 'failed'), ...base };
      case 'checkout.session.expired':
        return { ...this.sessionEvent(object, 'expired'), ...base };
      case 'refund.created':
      case 'refund.failed':
      case 'refund.updated': {
        const rejected = object.status === 'failed' || object.status === 'canceled';
        if (!rejected && object.status !== 'succeeded') return null;
        const chargeRef = idOf(object.payment_intent);
        const ref = str(object.id);
        if (!ref || typeof object.amount !== 'number' || !str(object.currency)) return null;
        return { ...base, status: rejected ? 'refund_failed' : 'refunded', ...(chargeRef ? { chargeRef } : {}), refund: { ref, amount: money(object.currency, object.amount) } };
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = this.subscriptionOf(object, event.type === 'customer.subscription.deleted');
        if (!subscription) return null;
        const orderId = str(object.metadata?.order_id);
        return { ...base, subscription, ...(orderId ? { orderId } : {}) };
      }
      default:
        return null;
    }
  }

  private sessionStatus(session: Json): PaymentEventStatus {
    if (session.status === 'expired') return 'expired';
    if (session.status === 'complete') return session.payment_status === 'paid' ? 'succeeded' : 'confirming';
    return 'pending';
  }

  private sessionEvent(session: Json, status: PaymentEventStatus): Omit<PaymentEvent, 'raw'> {
    if (session.metadata?.order_id && session.client_reference_id) {
      expectAnswer(session.metadata.order_id === session.client_reference_id, this.name, 'checkout.read', 'consistent order');
    }
    const providerRef = str(session.id);
    const chargeRef = idOf(session.payment_intent);
    const orderId = str(session.metadata?.order_id) ?? str(session.client_reference_id);
    const amount = typeof session.amount_total === 'number' && str(session.currency) ? money(session.currency, session.amount_total) : undefined;
    const subscriptionRef = idOf(session.subscription);
    return {
      ...(providerRef ? { providerRef } : {}),
      ...(chargeRef ? { chargeRef } : {}),
      ...(orderId ? { orderId } : {}),
      status,
      ...(amount ? { amount } : {}),
      ...(subscriptionRef && status === 'succeeded' ? { subscription: { ref: subscriptionRef, state: 'active' as const } } : {}),
      occurredAt: this.now(),
    };
  }

  /** In API versions since 2025-03-31 the period sits on the subscription item. Both places are read. */
  private subscriptionOf(sub: Json, deleted: boolean): SubscriptionUpdate | undefined {
    const ref = str(sub.id);
    const state = deleted ? 'canceled' : SUBSCRIPTION_STATES[String(sub.status)];
    if (!ref || !state) return undefined;
    const item = (sub.items?.data?.[0] ?? {}) as Json;
    const periodEnd = at(item.current_period_end) ?? at(sub.current_period_end);
    const planRef = idOf(item.price);
    return {
      ref,
      state,
      ...(periodEnd ? { periodEnd } : {}),
      ...(planRef ? { planRef } : {}),
      ...(typeof sub.cancel_at_period_end === 'boolean' ? { cancelAtPeriodEnd: sub.cancel_at_period_end } : {}),
    };
  }

  private sessionFields(input: CheckoutInput, recurring?: { interval: string; interval_count: number }): Json {
    const lineItem = input.planRef
      ? { price: input.planRef, quantity: 1 }
      : {
          quantity: 1,
          price_data: {
            currency: input.amount.currency.toLowerCase(),
            unit_amount: input.amount.minor.toString(),
            product_data: { name: input.title, ...(input.description ? { description: input.description } : {}) },
            ...(recurring ? { recurring } : {}),
          },
        };
    return {
      line_items: [lineItem],
      client_reference_id: input.orderId,
      metadata: { ...input.metadata, order_id: input.orderId },
      ...(input.returnUrls ? { success_url: input.returnUrls.success, cancel_url: input.returnUrls.cancel } : {}),
      ...(input.customer.id ? { customer: input.customer.id } : input.customer.email ? { customer_email: input.customer.email } : {}),
      ...(input.customer.locale ? { locale: input.customer.locale } : {}),
    };
  }

  private redirectOf(session: Json): RedirectCheckout {
    const providerRef = str(session.id);
    const url = str(session.url);
    expectAnswer(providerRef !== undefined && url !== undefined, this.name, 'checkout.create', 'id or url');
    const expiresAt = at(session.expires_at);
    return { kind: 'redirect', providerRef: providerRef as string, url: url as string, ...(expiresAt ? { expiresAt } : {}) };
  }

  private session(id: string): Promise<Json> {
    return this.call('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`, 'checkout.read');
  }

  private call(method: 'GET' | 'POST' | 'DELETE', path: string, operation: string, body?: Json, idempotencyKey?: string): Promise<Json> {
    return requestJson<Json>(this.fetchFn, {
      driver: this.name,
      operation,
      method,
      url: `${this.cfg.apiUrl}${path}`,
      headers: {
        authorization: `Bearer ${this.cfg.secretKey}`,
        'stripe-version': this.cfg.apiVersion,
        ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      ...(body ? { body: formEncode(body) } : {}),
      timeoutMs: this.cfg.timeoutMs,
    });
  }
}

