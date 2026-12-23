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
  previousWebhook: z.strictObject({ secret: z.string().startsWith('ws_'), expires: z.iso.datetime() }).optional(),
  /** The account (company) id, `biz_`. */
  accountId: z.string().min(1),
  /** The product of the inline variants, `prod_`. Absent: Whop picks the account default. */
  productId: z.string().min(1).optional(),
  environment: z.enum(['production', 'sandbox']).default('production'),
  /** Pins the API version (`Api-Version-Date`), for example `2026-11-10-1`. */
  apiVersionDate: z.string().min(1).default('2026-11-10-1'),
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
    const decimals = currencyDecimals(code);
    const currencyCode = str(currency)?.toUpperCase();
    if ((v.decimals !== undefined && v.decimals !== decimals) || (currencyCode && currencyCode !== code.toUpperCase())) {
      throw new LaunchwrightError('payments.money.invalid', 'Whop returned inconsistent currency units.');
    }
    return money(code, toMinor(String(v.amount), decimals));
  }
  const code = str(currency);
  if (!code || (typeof value !== 'number' && typeof value !== 'string')) return undefined;
  return money(code, toMinor(String(value), currencyDecimals(code)));
}

/** Minor units as the number in major units that Whop's price fields take. */
function major(amount: Money): number {
  const digits = currencyDecimals(amount.currency);
  const value = Number(toMajor(amount.minor, digits));
  if (!Number.isFinite(value) || toMinor(String(value), digits) !== amount.minor) {
    throw new LaunchwrightError('payments.money.invalid', 'Whop cannot represent this amount exactly.');
  }
  return value;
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

  async merchantIdentity(): Promise<{ account: string; environment: 'sandbox' | 'production' }> {
    const account = await this.call('GET', `/accounts/${encodeURIComponent(this.cfg.accountId)}`, 'account.read');
    expectAnswer(account.id === this.cfg.accountId, this.name, 'account.read', 'matching account');
    return { account: this.cfg.accountId, environment: this.cfg.environment };
  }

  async readResource(kind: 'products' | 'variants' | 'checkout_configurations' | 'payments' | 'memberships', id: string): Promise<Json> {
    const value = await this.call('GET', `/${kind}/${encodeURIComponent(id)}`, `${kind}.read`);
    const accounts = [value.account?.id, value.account_id];
    expectAnswer(value.id === id && accounts.every(v => !v || v === this.cfg.accountId), this.name, `${kind}.read`, 'matching resource');
    return value;
  }

  async writeCatalogue(kind: 'products' | 'variants', fields: Json, key: string, id?: string): Promise<string> {
    const path = id ? `/${kind}/${encodeURIComponent(id)}` : `/${kind}`;
    const result = await this.call(id ? 'PATCH' : 'POST', path, `${kind}.write`, id ? fields : { ...fields, account_id: this.cfg.accountId }, key);
    expectAnswer(!!str(result.id) && (!id || id === result.id), this.name, `${kind}.write`, 'resource id');
    return result.id;
  }

  async cataloguePage(cursor?: string, kind: 'products' | 'variants' = 'variants') {
    const query = new URLSearchParams({ account_id: this.cfg.accountId, first: '50' });
    if (cursor) query.set('after', cursor);
    const page = await this.call('GET', '/' + kind + '?' + query.toString(), kind + '.list');
    expectAnswer(Array.isArray(page.data) && typeof page.page_info?.has_next_page === 'boolean', this.name, kind + '.list', 'catalogue page');
    const next = page.page_info.has_next_page ? str(page.page_info.end_cursor) : undefined;
    expectAnswer(!page.page_info.has_next_page || !!next, this.name, kind + '.list', 'page cursor');
    return { items: page.data as Json[], next };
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
    const payment = input.chargeRef ? undefined : await this.checkoutPayment(input.providerRef);
    const paymentId = input.chargeRef ?? (payment?.status === 'paid' ? payment.id : undefined);
    if (!str(paymentId)) {
      throw new LaunchwrightError('payments.refund.unpaid', `Whop checkout ${input.providerRef} has no payment to refund.`, { context: { driver: this.name } });
    }
    await this.call('POST', `/payments/${encodeURIComponent(paymentId as string)}/refund`, 'refund.create', input.amount ? { partial_amount: major(input.amount) } : {}, input.idempotencyKey);
    return { status: 'pending', ...(input.amount ? { amount: input.amount } : {}) };
  }

  async verifyWebhook(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<PaymentEvent | null> {
    const id = header(headers, 'webhook-id');
    const timestamp = header(headers, 'webhook-timestamp');
    const signatures = header(headers, 'webhook-signature');
    if (!id || !timestamp || !signatures) throw signatureError(this.name, 'a webhook-id, webhook-timestamp or webhook-signature header is missing');
    if (!/^\d+$/.test(timestamp)) throw signatureError(this.name, 'webhook-timestamp is not Unix seconds');
    const parts = [`${id}.${timestamp}.`, raw];
    const v1 = parseSignatureHeader(signatures).get('v1') ?? [];
    const received = verifiedAt ?? this.now();
    const previous = this.cfg.previousWebhook;
    const keys = [this.cfg.webhookSecret];
    if (previous && Date.parse(previous.expires) > +received) keys.push(previous.secret);
    if (!keys.some(key => v1.some(sig => base64Matches(key, parts, sig)))) throw signatureError(this.name, 'no v1 signature matches the body');
    requireFresh(this.name, timestamp, received, this.cfg.toleranceSec, 'webhook-timestamp is outside the tolerance');
    const body = parseJsonBody(this.name, raw);
    if ((body.api_version && body.api_version !== 'v1') || (body.api_version_date && body.api_version_date !== this.cfg.apiVersionDate)) {
      throw signatureError(this.name, 'unsupported API version');
    }
    const owners = [body.account_id, body.data?.account_id, body.data?.account?.id, body.data?.payment?.account_id];
    if (owners.some((owner) => owner && owner !== this.cfg.accountId)) throw signatureError(this.name, 'account mismatch');
    // Each retry keeps the same webhook-id, so it is the event id.
    return this.mapEvent(body, id);
  }

  async fetchStatus(providerRef: string, known?: { chargeRef?: string | null; seller?: string | null }): Promise<PaymentEvent> {
    const payment = await this.checkoutPayment(providerRef, known?.chargeRef);
    if (!payment) return { providerRef, status: 'pending', occurredAt: this.now(), raw: null };
    return { ...this.paymentEvent(payment, PAYMENT_STATES[String(payment.status)] ?? 'pending'), providerRef, raw: payment };
  }

  /** A Whop webhook body in one shape, or null for an event type this driver does not read. */
  mapEvent(body: Json, eventId: string): PaymentEvent | null {
    const data = (body.data ?? {}) as Json;
    const base = { eventId, occurredAt: date(body.timestamp) ?? this.now(), raw: body };
    switch (body.type) {
      case 'payment.succeeded':
        expectAnswer(data.status === 'paid' && !!str(data.id), this.name, 'payment.read', 'paid charge');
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
        const chargeRef = str(data.payment?.id) ?? str(data.payment_id);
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
      case 'membership.deactivated':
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
    const providerRef = str(data.checkout_configuration_id) ?? str(data.checkout_configuration?.id);
    const chargeRef = str(data.id);
    const orderId = str(data.metadata?.order_id);
    const membership = str(data.membership_id) ?? str(data.membership?.id);
    const amount = whopMoney(data.subtotal ?? data.total, data.currency);
    const renewal = membership !== undefined && (providerRef === undefined || data.billing_reason === 'subscription_cycle');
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

  private async checkoutPayment(checkoutId: string, chargeRef?: string | null): Promise<Json | undefined> {
    const configuration = await this.readResource('checkout_configurations', checkoutId);
    const variantId = str(configuration.variant?.id ?? configuration.variant_id);
    if (!variantId) return undefined;
    const query = new URLSearchParams({ account_id: this.cfg.accountId, variant_id: variantId, first: '10' });
    const visited = new Set<string>();
    let found: Json | undefined;
    for (;;) {
      const page = await this.call('GET', `/payments?${query.toString()}`, 'payments.list');
      expectAnswer(Array.isArray(page.data), this.name, 'payments.list', 'payment list');
      for (const row of page.data) {
        const refs = [row.checkout_configuration_id, row.checkout_configuration?.id];
        if (!refs.includes(checkoutId) && (!chargeRef || chargeRef !== row.id)) continue;
        const order = row.metadata?.order_id;
        const owners = [row.account_id, row.account?.id];
        const valid = owners.every((v) => !v || v === this.cfg.accountId) && refs.every((v) => !v || v === checkoutId)
          && (!order || !configuration.metadata?.order_id || order === configuration.metadata.order_id)
          && (!row.variant_id || row.variant_id === variantId) && (!chargeRef || row.id === chargeRef);
        expectAnswer(valid && !!str(row.id), this.name, 'payments.list', 'consistent checkout identity');
        if (found?.status === 'paid' && row.status === 'paid' && row.id !== found.id) {
          throw new LaunchwrightError('payments.whop.ambiguous', 'Several payments claim this checkout.');
        }
        if (!found || row.status === 'paid') found = row;
      }
      if (!page.page_info?.has_next_page) return found;
      const cursor = str(page.page_info.end_cursor);
      expectAnswer(cursor !== undefined && !visited.has(cursor), this.name, 'payments.list', 'new page cursor');
      visited.add(cursor);
      query.set('after', cursor);
    }
  }

  private call(method: 'GET' | 'POST' | 'PATCH', path: string, operation: string, body?: Json, idempotencyKey?: string): Promise<Json> {
    return requestJson<Json>(this.fetchFn, {
      driver: this.name,
      operation,
      method,
      url: `${WHOP_API_URLS[this.cfg.environment]}${path}`,
      headers: {
        authorization: `Bearer ${this.cfg.apiKey}`,
        'api-version-date': this.cfg.apiVersionDate,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      timeoutMs: this.cfg.timeoutMs,
    });
  }
}
