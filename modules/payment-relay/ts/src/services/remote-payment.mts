import { BaseDriver, CLOCK, type Clock, provider, safeEqual, systemClock, z } from '@launchwrighthq/kernel';
import {
  type CancelOptions, type CheckoutInput, type DriverDeps, moneyJson, type PayMethod, PAYMENT_DRIVERS,
  PAYMENT_SPEC_VERSION, type PaymentDriver, type PaymentEvent, type RedirectCheckout, type RefundRequest,
  type RefundResult, requestJson, type SubscriptionInput, type WebhookHeaders,
} from '@launchwrighthq/payments';
import { key } from '../config.mts';
import { type Billing, storefrontPlanSchema, type StorefrontProduct, storefrontProductSchema } from '../drivers/storefront-product/contract.mts';
import type { RelayRequest } from './checkout.mts';
import { requireEvidence } from './provider-adapter.mts';
import { remoteCallback } from './remote-callback.mts';

const driver = 'payment-relay';
const origin = z.url().refine(value => URL.canParse(value) && value.startsWith('https://') && new URL(value).origin === value);
const secret = z.string().min(32);
const consumer = z.strictObject({ origin, consumer: key });
const registration = consumer.extend({ planToken: secret });
export const remotePaymentConfig = consumer.extend({
  environment: z.enum(['sandbox', 'production']),
  storeOrigins: z.array(origin).min(1),
  runtimeKey: secret,
  webhookSecret: secret,
}).refine(value => !safeEqual(value.runtimeKey, value.webhookSecret));

const id = z.string().min(1).max(128);
const status = z.object({
  checkoutId: z.uuid(), paymentId: id.nullable(), state: id, createdAt: z.iso.datetime().optional(), paidThrough: z.iso.datetime().nullish(),
  chargeId: id.nullish(), subscriptionId: id.nullish(), delivery: id.nullish(),
});
const reviewed = z.object({ checkoutId: z.uuid(), reviewUrl: z.url(), expires: z.iso.datetime() });
const prepared = z.object({ checkoutId: z.uuid(), action: z.url(), expires: z.iso.datetime() });

function call(deps: DriverDeps, host: string, token: string, path: string, data?: object) {
  return requestJson<unknown>(deps.fetch ?? globalThis.fetch, {
    driver, operation: path.split('/')[1] ?? driver,
    method: data ? 'POST' : 'GET', url: host + '/v1/payment-relay' + path,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
}

/** Use the catalogue credential in the registration process only. */
export async function registerOffer(
  config: z.infer<typeof registration>, product: StorefrontProduct, expected?: string, deps: DriverDeps = {},
) {
  const { origin, consumer, planToken } = registration.parse(config);
  const result = await call(deps, origin, planToken, '/products/register', { consumer, product: storefrontProductSchema.parse(product), expected });
  return z.object({ preview: id, report: z.array(z.record(z.string(), z.unknown())), applied: z.boolean(), version: z.number().int() }).parse(result);
}

type RemoteRequest = Omit<RelayRequest, 'consumer' | 'paymentId'> & { paymentId: string };

/** The consumer sends logical offers. Only the store has a merchant credential. */
export class RemotePaymentDriver extends BaseDriver implements PaymentDriver {
  readonly limits = {};
  private readonly cfg: z.infer<typeof remotePaymentConfig>;
  private readonly clock: Clock;

  constructor(config: Record<string, unknown>, private readonly deps: DriverDeps = {}) {
    super(driver, PAYMENT_SPEC_VERSION, ['hostedCheckout', 'subscriptions', 'webhooks', 'refunds']);
    this.cfg = remotePaymentConfig.parse(config);
    this.clock = deps.clock ?? systemClock;
  }

  async listMethods(): Promise<PayMethod[]> {
    return [{ id: 'card', kind: 'card', label: 'Card' }];
  }

  private send(path: string, data?: object) {
    return call(this.deps, this.cfg.origin, this.cfg.runtimeKey, path, data ? { ...data, consumer: this.cfg.consumer } : undefined);
  }

  private checkLink(url: string, purpose: 'review' | 'checkout', expires: string, checkoutId?: string) {
    const { origin, pathname } = new URL(url);
    const [base, kind, token] = pathname.split('/');
    const [ref, signature] = token?.split('.') ?? [];
    requireEvidence(this.cfg.storeOrigins.includes(origin) && base === '' && kind === purpose);
    requireEvidence(z.uuid().safeParse(ref).success && (!checkoutId || ref === checkoutId));
    requireEvidence(signature && /^[0-9a-f]{64}$/.test(signature) && url === origin + '/' + purpose + '/' + ref + '.' + signature);
    requireEvidence(Date.parse(expires) > this.clock.now());
  }

  async prepare(input: RemoteRequest) {
    id.parse(input.paymentId);
    const result = prepared.parse(await this.send('/intents', input));
    this.checkLink(result.action, 'checkout', result.expires, result.checkoutId);
    return result;
  }

  async review(input: RemoteRequest) {
    id.parse(input.paymentId);
    const result = reviewed.parse(await this.send('/checkouts', input));
    this.checkLink(result.reviewUrl, 'review', result.expires, result.checkoutId);
    return result;
  }

  private async start(input: CheckoutInput, billing: Billing): Promise<RedirectCheckout> {
    requireEvidence(input.offer && !input.planRef && input.ui !== 'embed' && input.returnUrls?.success);
    const { buyer, product, plan, title } = input.offer;
    const result = await this.review({
      buyer, product, paymentId: input.idempotencyKey, attempt: input.idempotencyKey, method: input.method ?? 'card',
      plan: storefrontPlanSchema.parse({ key: plan, title, ...moneyJson(input.amount), billing }),
      returnUrl: input.returnUrls.success,
    });
    return { kind: 'redirect', providerRef: result.checkoutId, url: result.reviewUrl, expiresAt: new Date(result.expires) };
  }

  createCheckout(input: CheckoutInput) {
    return this.start(input, { kind: 'one_time' });
  }

  createSubscription(input: SubscriptionInput) {
    return this.start(input, { kind: 'recurring', unit: 'day', count: input.periodDays });
  }

  async status(checkoutId: string) {
    const result = status.parse(await this.send('/checkouts/' + z.uuid().parse(checkoutId)));
    requireEvidence(result.checkoutId === checkoutId);
    return result;
  }

  async fetchStatus(providerRef: string): Promise<PaymentEvent> {
    const result = await this.status(providerRef);
    requireEvidence(result.paymentId);
    return { providerRef, paymentId: result.paymentId, status: 'pending', occurredAt: this.clock.date(), raw: result };
  }

  async verifyWebhook(raw: Uint8Array, headers: WebhookHeaders): Promise<PaymentEvent> {
    return remoteCallback(this.cfg, raw, headers, this.clock.now());
  }

  async cancelSubscription(subscriptionId: string, { atPeriodEnd, paymentId }: CancelOptions): Promise<void> {
    requireEvidence(atPeriodEnd && paymentId);
    const result = await this.send('/subscriptions/cancel', { subscriptionId, paymentId });
    z.object({ status: z.enum(['pending', 'confirmed']), effectiveAt: z.iso.datetime().nullable() }).parse(result);
  }

  async refund(input: RefundRequest): Promise<RefundResult> {
    requireEvidence(input.paymentId && input.chargeRef && input.amount);
    const result = await this.send('/refunds', {
      paymentId: input.paymentId, requestId: input.idempotencyKey, chargeId: input.chargeRef,
      amount: moneyJson(input.amount), reason: input.reason ?? 'Requested by merchant',
    });
    const answer = z.object({ requestId: id, status: z.enum(['pending', 'succeeded']), refundId: id.optional() }).parse(result);
    requireEvidence(answer.requestId === input.idempotencyKey);
    return { status: 'pending', amount: input.amount, ...(answer.refundId ? { ref: answer.refundId } : {}) };
  }
}

export const remotePaymentProvider = provider({
  name: 'payment-relay-client',
  requires: ['kernel', 'payments'],
  register(app) {
    app.get(PAYMENT_DRIVERS).extend(driver, (cfg, c) => new RemotePaymentDriver(cfg, { clock: c.get(CLOCK) }));
  },
});
