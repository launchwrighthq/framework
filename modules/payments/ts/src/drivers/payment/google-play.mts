// Google Play Billing. The app buys with `obfuscatedAccountId` set to the payment id, so Google names
// the payment in every purchase. The app posts the purchase token, and `verifyPurchase` reads the
// purchase from the Play Developer API with a service account token. Real-time Developer
// Notifications arrive as a Pub/Sub push: the push token (an RS256 JWT of Google, checked against
// Google's JWKS) proves the sender, and the notification is only a trigger. Every fact comes from
// the Play Developer API.
import type { webcrypto } from 'node:crypto';
import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { currencyDecimals, type Money, money } from '../../services/money.mts';
import { type DriverDeps, type FetchFn, requestJson } from '../../services/provider-http.mts';
import { pemKey, signJwt, verifyRs256 } from '../../services/store-jwt.mts';
import {
  type CheckoutInput,
  header,
  invalidWebhook,
  type PayMethod,
  PAYMENT_SPEC_VERSION,
  type PaymentDriver,
  type PaymentEvent,
  type PaymentLimits,
  parseJsonBody,
  signatureError,
  type StoreCheckout,
  type StorePurchase,
  type SubscriptionInput,
  type SubscriptionUpdate,
  type WebhookHeaders,
} from './contract.mts';

export const PLAY_API_URL = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

/** The default of `voidLookbackMs`: a day. */
const VOID_LOOKBACK_MS = 24 * 3_600_000;

export const googlePlayPaymentConfig = z.strictObject({
  /** The package name of the app. A notification of another package is ignored. */
  packageName: z.string().min(1),
  /** The service account with the Play Developer API role. */
  serviceAccount: z.looseObject({
    client_email: z.string().min(1),
    private_key: z.string().min(1),
    token_uri: z.url().default('https://oauth2.googleapis.com/token'),
  }),
  /** The audience of the Pub/Sub push subscription. Required for notifications. */
  pushAudience: z.string().min(1),
  /** The account that the push subscription signs as. Default: `serviceAccount.client_email`. */
  pushEmail: z.string().min(1).optional(),
  jwksUrl: z.url().default(GOOGLE_JWKS_URL),
  timeoutMs: z.number().int().positive().default(10_000),
  /** How far before an event the driver looks for a voided order, so a late delivery still finds it. */
  voidLookbackMs: z.number().int().positive().default(VOID_LOOKBACK_MS),
});
export type GooglePlayPaymentConfig = z.infer<typeof googlePlayPaymentConfig>;

type Json = Record<string, any>;

/** `SubscriptionNotification.notificationType` of the Play Developer API. */
const SUB = { RECOVERED: 1, RENEWED: 2, CANCELED: 3, PURCHASED: 4, ON_HOLD: 5, RESTARTED: 7, REVOKED: 12, EXPIRED: 13 } as const;
/** `OneTimeProductNotification.notificationType`: purchased. */
const ONE_TIME_PURCHASED = 1;
/** `refundType` 2: part of a multi-quantity order. The payment stays paid. */
const PARTIAL_REFUND = 2;
/** A subscription that still entitles: active, in its grace period, or canceled and paid through. */
const ENTITLED = new Set(['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED']);

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function unverified(reason: string): LaunchwrightError {
  return new LaunchwrightError('payments.purchase.unverified', `Google Play does not confirm the purchase: ${reason}.`, { context: { driver: 'google-play', reason } });
}

/** A Play `Money` (`{ currencyCode, units, nanos }`) in minor units. */
function playMoney(m: Json | undefined): Money | undefined {
  const currency = str(m?.currencyCode);
  if (!currency) return undefined;
  const decimals = currencyDecimals(currency);
  const units = BigInt(String(m?.units ?? '0'));
  const nanos = BigInt(Math.trunc(Number(m?.nanos ?? 0)));
  return money(currency, units * 10n ** BigInt(decimals) + (nanos * 10n ** BigInt(decimals)) / 1_000_000_000n);
}

/** `<product id>:<purchase token>`: what a cancel needs. A product id holds no colon. */
export function playSubscriptionRef(productId: string, token: string): string {
  return `${productId}:${token}`;
}

export class GooglePlayPaymentDriver extends BaseDriver implements PaymentDriver {
  readonly limits: PaymentLimits = {};
  private readonly cfg: GooglePlayPaymentConfig;
  private readonly fetchFn: FetchFn;
  private readonly now: () => Date;
  private access: { token: string; until: number } | undefined;
  private keys: { list: Array<webcrypto.JsonWebKey & { kid?: string }>; until: number } | undefined;

  constructor(cfg: Record<string, unknown>, deps: DriverDeps = {}) {
    super('google-play', PAYMENT_SPEC_VERSION, ['storePurchase', 'subscriptions', 'webhooks']);
    this.cfg = googlePlayPaymentConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
    const clock = deps.clock ?? systemClock;
    this.now = () => clock.date();
  }

  async listMethods(): Promise<PayMethod[]> {
    return [{ id: 'google-play', label: 'Google Play', kind: 'wallet' }];
  }

  /** The app buys `planRef` with `obfuscatedAccountId` set to the payment id. No server call. */
  async createCheckout(input: CheckoutInput): Promise<StoreCheckout> {
    if (!input.planRef) throw new LaunchwrightError('payments.plan.required', 'A Google Play checkout needs planRef, the product id.', { context: { driver: this.name } });
    return { kind: 'store', providerRef: input.idempotencyKey, productId: input.planRef, accountToken: input.idempotencyKey };
  }

  async createSubscription(input: SubscriptionInput): Promise<StoreCheckout> {
    return this.createCheckout(input);
  }

  /** `ref` is `<product id>:<purchase token>`. Google stops the next charge; the paid period runs out. */
  async cancelSubscription(ref: string): Promise<void> {
    const at = ref.indexOf(':');
    if (at <= 0) throw new LaunchwrightError('payments.ref.invalid', 'A Google Play subscription ref is <product id>:<purchase token>.', { context: { driver: this.name } });
    const productId = ref.slice(0, at);
    const token = ref.slice(at + 1);
    await this.play('POST', `purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:cancel`, 'subscription.cancel');
  }

  /**
   * Reads the purchase as a subscription, else as a one-time product. It must pay this payment
   * (`obfuscatedExternalAccountId`), and a subscription must entitle now. A purchase that Google
   * waits to see acknowledged is acknowledged here, or Google refunds it after 3 days.
   */
  async verifyPurchase(purchase: StorePurchase): Promise<PaymentEvent> {
    const sub = await this.play('GET', `purchases/subscriptionsv2/tokens/${encodeURIComponent(purchase.token)}`, 'subscription.read');
    if (sub) {
      const event = this.subscriptionEvent(sub, purchase.productId, purchase.token);
      if (!event) throw unverified('the subscription does not entitle now');
      if (event.providerRef !== purchase.providerRef) throw unverified('the subscription pays another payment');
      if (sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING') await this.acknowledge('subscriptions', purchase.productId, purchase.token);
      return { ...event, raw: sub };
    }
    const product = await this.play('GET', `purchases/products/${encodeURIComponent(purchase.productId)}/tokens/${encodeURIComponent(purchase.token)}`, 'product.read');
    if (!product || product.purchaseState !== 0 || !str(product.orderId)) throw unverified('no purchased product holds the token');
    if (product.obfuscatedExternalAccountId !== purchase.providerRef) throw unverified('the product purchase pays another payment');
    if (product.acknowledgementState === 0) await this.acknowledge('products', purchase.productId, purchase.token);
    return { providerRef: purchase.providerRef, productId: purchase.productId, chargeRef: String(product.orderId), status: 'succeeded', occurredAt: this.now(), raw: product };
  }

  async verifyWebhook(raw: Uint8Array, headers: WebhookHeaders): Promise<PaymentEvent | null> {
    const bearer = /^Bearer (\S+)$/.exec(header(headers, 'authorization'))?.[1];
    if (!bearer) throw signatureError(this.name, 'header Authorization has no push token');
    await this.checkPushToken(bearer);
    const envelope = parseJsonBody(this.name, raw);
    const data = str(envelope.message?.data);
    const messageId = str(envelope.message?.messageId) ?? str(envelope.message?.message_id);
    if (!data || !messageId) throw invalidWebhook(this.name, 'the push has no message data or message id');
    let n: Json;
    try {
      n = JSON.parse(Buffer.from(data, 'base64').toString('utf8')) as Json;
    } catch (cause) {
      throw invalidWebhook(this.name, 'the message data is not base64 JSON', cause);
    }
    if (n.testNotification || n.packageName !== this.cfg.packageName) return null;
    const eventMs = Number(n.eventTimeMillis ?? 0);
    const base = { eventId: messageId, occurredAt: Number.isFinite(eventMs) && eventMs > 0 ? new Date(eventMs) : this.now() };
    if (n.subscriptionNotification) return this.onSubscription(n.subscriptionNotification as Json, base);
    if (n.oneTimeProductNotification) {
      const o = n.oneTimeProductNotification as Json;
      if (o.notificationType !== ONE_TIME_PURCHASED || !str(o.sku) || !str(o.purchaseToken)) return null;
      const product = await this.play('GET', `purchases/products/${encodeURIComponent(o.sku)}/tokens/${encodeURIComponent(o.purchaseToken)}`, 'product.read');
      const providerRef = str(product?.obfuscatedExternalAccountId);
      if (!product || product.purchaseState !== 0 || !str(product.orderId) || !providerRef) return null;
      return { ...base, providerRef, productId: o.sku, chargeRef: String(product.orderId), status: 'succeeded', raw: product };
    }
    if (n.voidedPurchaseNotification) {
      const v = n.voidedPurchaseNotification as Json;
      if (!str(v.orderId) || v.refundType === PARTIAL_REFUND) return null;
      // Google's voided list confirms the refund; the notification alone moves nothing.
      if (!(await this.voided(eventMs - this.cfg.voidLookbackMs)).has(v.orderId)) return null;
      return { ...base, chargeRef: String(v.orderId), status: 'refunded', raw: v };
    }
    return null;
  }

  /** A store purchase waits for the app or a notification. The order id alone reads nothing. */
  async fetchStatus(providerRef: string): Promise<PaymentEvent> {
    return { providerRef, status: 'pending', occurredAt: this.now(), raw: null };
  }

  private async onSubscription(s: Json, base: { eventId: string; occurredAt: Date }): Promise<PaymentEvent | null> {
    const productId = str(s.subscriptionId);
    const token = str(s.purchaseToken);
    if (!productId || !token) return null;
    const type = Number(s.notificationType);
    const sub = await this.play('GET', `purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`, 'subscription.read');
    if (!sub) return null;
    const ref = playSubscriptionRef(productId, token);
    const item = (sub.lineItems as Json[] | undefined)?.find((l) => l.productId === productId);
    const periodEnd = str(item?.expiryTime) ? new Date(item?.expiryTime as string) : undefined;
    const update = (state: SubscriptionUpdate['state']): PaymentEvent => ({ ...base, subscription: { ref, state, ...(periodEnd ? { periodEnd } : {}) }, raw: sub });
    switch (type) {
      case SUB.PURCHASED:
      case SUB.RENEWED:
      case SUB.RECOVERED: {
        const event = this.subscriptionEvent(sub, productId, token);
        if (!event) return null;
        return { ...event, ...base, ...(type !== SUB.PURCHASED ? { renewal: true } : {}), raw: sub };
      }
      case SUB.RESTARTED:
        return update('active');
      case SUB.CANCELED:
      case SUB.EXPIRED:
        return update('canceled');
      case SUB.ON_HOLD:
        return update('past_due');
      case SUB.REVOKED: {
        const orderId = str(item?.latestSuccessfulOrderId) ?? str(sub.latestOrderId);
        return orderId ? { ...base, chargeRef: orderId, status: 'refunded', raw: sub } : null;
      }
      default:
        return null;
    }
  }

  /** The paid period of a subscription that entitles now, as a settlement of its payment. */
  private subscriptionEvent(sub: Json, productId: string, token: string): Omit<PaymentEvent, 'raw'> | null {
    const item = (sub.lineItems as Json[] | undefined)?.find((l) => l.productId === productId);
    const orderId = str(item?.latestSuccessfulOrderId) ?? str(sub.latestOrderId);
    const expiry = str(item?.expiryTime) ? new Date(item?.expiryTime as string) : undefined;
    const providerRef = str(sub.externalAccountIdentifiers?.obfuscatedExternalAccountId);
    if (!orderId || !expiry || !providerRef || !ENTITLED.has(String(sub.subscriptionState)) || expiry.getTime() <= this.now().getTime()) return null;
    // The storefront price of the next period, so it is only a record.
    const amount = playMoney(item?.autoRenewingPlan?.recurringPrice);
    const trial = item?.offerPhase?.freeTrial !== undefined;
    return {
      providerRef,
      productId,
      chargeRef: orderId,
      status: 'succeeded',
      ...(amount ? { amount } : {}),
      ...(trial ? { trial: true } : {}),
      subscription: { ref: playSubscriptionRef(productId, token), state: trial ? 'trialing' : 'active', periodEnd: expiry },
      occurredAt: this.now(),
    };
  }

  private async acknowledge(kind: 'subscriptions' | 'products', productId: string, token: string): Promise<void> {
    await this.play('POST', `purchases/${kind}/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, 'purchase.acknowledge');
  }

  /** The order ids that Google voided since `sinceMs`: a refund or a chargeback. */
  private async voided(sinceMs: number): Promise<Set<string>> {
    const answer = await this.play('GET', `purchases/voidedpurchases?startTime=${Math.max(0, Math.trunc(sinceMs))}&type=1`, 'voided.read');
    const list = Array.isArray(answer?.voidedPurchases) ? (answer.voidedPurchases as Json[]) : [];
    return new Set(list.map((v) => String(v.orderId)));
  }

  /** The push token must be Google's, for this audience, from the push account, with a verified email. */
  private async checkPushToken(token: string): Promise<void> {
    const expect = { aud: this.cfg.pushAudience, iss: ISSUERS, at: this.now() };
    let claims: Json;
    try {
      claims = verifyRs256(token, await this.jwks(false), expect);
    } catch (first) {
      // A key that Google rotated in: read the JWKS again once.
      if (!(first instanceof LaunchwrightError) || first.context?.reason !== 'no key of the JWKS has the kid of the token') {
        throw signatureError(this.name, first instanceof LaunchwrightError ? String(first.context?.reason ?? first.code) : 'the push token does not verify');
      }
      try {
        claims = verifyRs256(token, await this.jwks(true), expect);
      } catch (again) {
        throw signatureError(this.name, again instanceof LaunchwrightError ? String(again.context?.reason ?? again.code) : 'the push token does not verify');
      }
    }
    const email = (this.cfg.pushEmail ?? this.cfg.serviceAccount.client_email).toLowerCase();
    if (claims.email_verified !== true || String(claims.email ?? '').toLowerCase() !== email) throw signatureError(this.name, 'the push token is not from the push account');
  }

  private async jwks(force: boolean): Promise<Array<webcrypto.JsonWebKey & { kid?: string }>> {
    const now = this.now().getTime();
    if (!force && this.keys && this.keys.until > now) return this.keys.list;
    const answer = await requestJson<Json>(this.fetchFn, { driver: this.name, operation: 'jwks.read', method: 'GET', url: this.cfg.jwksUrl, timeoutMs: this.cfg.timeoutMs });
    const list = Array.isArray(answer.keys) ? (answer.keys as Array<webcrypto.JsonWebKey & { kid?: string }>) : [];
    this.keys = { list, until: now + 3_600_000 };
    return list;
  }

  /** The OAuth access token of the service account (RS256 JWT bearer grant), cached until a minute before it ends. */
  private async accessToken(): Promise<string> {
    const now = this.now().getTime();
    if (this.access && this.access.until > now) return this.access.token;
    const account = this.cfg.serviceAccount;
    const nowS = Math.floor(now / 1000);
    const assertion = signJwt('RS256', { typ: 'JWT' }, { iss: account.client_email, scope: SCOPE, aud: account.token_uri, iat: nowS, exp: nowS + 3600 }, pemKey(account.private_key));
    const answer = await requestJson<Json>(this.fetchFn, {
      driver: this.name,
      operation: 'token.create',
      method: 'POST',
      url: account.token_uri,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      timeoutMs: this.cfg.timeoutMs,
    });
    const token = str(answer.access_token);
    const ttl = typeof answer.expires_in === 'number' ? answer.expires_in : 0;
    if (!token || ttl <= 60) throw new LaunchwrightError('payments.provider.answer', 'google-play token.create: the answer has no access_token.', { context: { driver: this.name } });
    this.access = { token, until: now + (ttl - 60) * 1000 };
    return token;
  }

  /** One Play Developer API call. Null on 404 and 410 (no such purchase, or one too old to read). */
  private async play(method: 'GET' | 'POST', path: string, operation: string): Promise<Json | null> {
    try {
      return await requestJson<Json>(this.fetchFn, {
        driver: this.name,
        operation,
        method,
        url: `${PLAY_API_URL}/${encodeURIComponent(this.cfg.packageName)}/${path}`,
        headers: { authorization: `Bearer ${await this.accessToken()}`, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
        ...(method === 'POST' ? { body: '{}' } : {}),
        timeoutMs: this.cfg.timeoutMs,
      });
    } catch (error) {
      const status = error instanceof LaunchwrightError ? error.context?.status : undefined;
      if (status === 404 || status === 410) return null;
      throw error;
    }
  }
}
