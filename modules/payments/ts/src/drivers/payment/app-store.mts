// Apple In-App Purchase. The app buys in StoreKit with `appAccountToken` set to the payment id, so
// Apple names the payment in every transaction. The app posts the signed transaction, and
// `verifyPurchase` reads that transaction from the App Store Server API (production first, then
// the sandbox, as Apple asks): the client's JWS only names the transaction. App Store Server
// Notifications v2 bring renewals, refunds and renewal state changes. A notification is a JWS
// whose `x5c` chain must end on Apple Root CA - G3, so the signature travels in the body.
import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { currencyDecimals, type Money, money } from '../../services/money.mts';
import { type DriverDeps, type FetchFn, requestJson } from '../../services/provider-http.mts';
import { APPLE_ROOT_G3_SHA256, decodeJws, pemKey, signJwt, verifyAppleJws } from '../../services/store-jwt.mts';
import {
  type CheckoutInput,
  invalidWebhook,
  type PayMethod,
  PAYMENT_SPEC_VERSION,
  type PaymentDriver,
  type PaymentEvent,
  type PaymentLimits,
  signatureError,
  type StoreCheckout,
  type StorePurchase,
  type SubscriptionInput,
  type SubscriptionUpdate,
  type WebhookHeaders,
} from './contract.mts';

export const APP_STORE_API_URLS = ['https://api.storekit.itunes.apple.com', 'https://api.storekit-sandbox.itunes.apple.com'] as const;

export const appStorePaymentConfig = z.object({
  /** The App Store Connect API key: issuer id, key id and the `.p8` PEM. */
  issuerId: z.string().min(1),
  keyId: z.string().min(1),
  privateKey: z.string().min(1),
  /** The bundle id of the app. A transaction or a notification of another app is refused. */
  bundleId: z.string().min(1),
  /** `both` asks production, then the sandbox (App Review and TestFlight buy in the sandbox). */
  environment: z.enum(['production', 'sandbox', 'both']).default('both'),
  /** The SHA-256 fingerprints of the roots that a notification chain may end on. */
  roots: z.array(z.string().min(1)).min(1).default([APPLE_ROOT_G3_SHA256]),
  timeoutMs: z.number().int().positive().default(10_000),
});
export type AppStorePaymentConfig = z.infer<typeof appStorePaymentConfig>;

type Json = Record<string, any>;

/** A bearer token lives 20 minutes at most. Apple refuses one over 60. */
const TOKEN_TTL_S = 20 * 60;
const SUBSCRIPTION = 'Auto-Renewable Subscription';
/** `offerDiscountType` of an introductory offer that charges nothing. */
const FREE_TRIAL = 'FREE_TRIAL';

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function unverified(reason: string): LaunchwrightError {
  return new LaunchwrightError('payments.purchase.unverified', `The App Store does not confirm the purchase: ${reason}.`, { context: { driver: 'app-store', reason } });
}

/** Apple's `price` is in thousandths of a currency unit. */
function priceOf(tx: Json): Money | undefined {
  const currency = str(tx.currency);
  if (typeof tx.price !== 'number' || !currency) return undefined;
  const decimals = currencyDecimals(currency);
  return money(currency, (BigInt(tx.price) * 10n ** BigInt(decimals)) / 1000n);
}

export class AppStorePaymentDriver extends BaseDriver implements PaymentDriver {
  readonly limits: PaymentLimits = {};
  private readonly cfg: AppStorePaymentConfig;
  private readonly fetchFn: FetchFn;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, deps: DriverDeps = {}) {
    super('app-store', PAYMENT_SPEC_VERSION, ['storePurchase', 'subscriptions', 'webhooks']);
    this.cfg = appStorePaymentConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? ((input, init) => fetch(input, init));
    const clock = deps.clock ?? systemClock;
    this.now = () => clock.date();
  }

  async listMethods(): Promise<PayMethod[]> {
    return [{ id: 'app-store', label: 'App Store', kind: 'wallet' }];
  }

  /** The app buys `planRef` with `appAccountToken` set to the payment id. No server call. */
  async createCheckout(input: CheckoutInput): Promise<StoreCheckout> {
    if (!input.planRef) throw new LaunchwrightError('payments.plan.required', 'An App Store checkout needs planRef, the product id.', { context: { driver: this.name } });
    return { kind: 'store', providerRef: input.idempotencyKey, productId: input.planRef, accountToken: input.idempotencyKey };
  }

  async createSubscription(input: SubscriptionInput): Promise<StoreCheckout> {
    return this.createCheckout(input);
  }

  /** The buyer stops an App Store subscription in the settings of the device. The server cannot. */
  async cancelSubscription(): Promise<void> {
    throw new LaunchwrightError('payments.capability', 'The buyer cancels an App Store subscription on the device.', { context: { driver: this.name } });
  }

  async verifyPurchase(purchase: StorePurchase): Promise<PaymentEvent> {
    const claimed = str(decodeJws(purchase.token).payload.transactionId);
    if (!claimed) throw unverified('the signed transaction names no transaction id');
    const tx = await this.transaction(claimed);
    if (!tx) throw unverified('no environment holds the transaction');
    if (tx.bundleId !== this.cfg.bundleId || tx.productId !== purchase.productId) throw unverified('the transaction is for another app or product');
    if (tx.revocationDate !== undefined) throw unverified('the transaction is revoked');
    if (str(tx.appAccountToken)?.toLowerCase() !== purchase.providerRef.toLowerCase()) throw unverified('the transaction pays another payment');
    if (this.lapsed(tx)) throw unverified('the subscription period has ended');
    return { ...this.purchaseEvent(tx), raw: tx };
  }

  async verifyWebhook(raw: Uint8Array, _headers: WebhookHeaders): Promise<PaymentEvent | null> {
    let body: unknown;
    try {
      body = JSON.parse(Buffer.from(raw).toString('utf8'));
    } catch (cause) {
      throw signatureError(this.name, `the body is not JSON with a signedPayload (${cause instanceof Error ? cause.name : 'error'})`);
    }
    const signed = typeof body === 'object' && body !== null ? str((body as Json).signedPayload) : undefined;
    if (!signed) throw signatureError(this.name, 'the body has no signedPayload');
    const at = this.now();
    let notification: Json;
    let tx: Json | undefined;
    try {
      notification = verifyAppleJws(signed, this.cfg.roots, at);
      const signedTx = str(notification.data?.signedTransactionInfo);
      tx = signedTx ? verifyAppleJws(signedTx, this.cfg.roots, at) : undefined;
    } catch (cause) {
      throw signatureError(this.name, cause instanceof LaunchwrightError ? String(cause.context?.reason ?? cause.code) : 'the JWS does not verify');
    }
    const type = str(notification.notificationType);
    const eventId = str(notification.notificationUUID);
    if (!type || !eventId) throw invalidWebhook(this.name, 'the notification has no notificationType or notificationUUID');
    if (notification.data?.bundleId !== this.cfg.bundleId || !tx) return null;
    return this.mapNotification(type, str(notification.subtype), tx, eventId);
  }

  /** The truth of a payment whose transaction is known (its charge ref). Without one, it waits for the app. */
  async fetchStatus(providerRef: string, known: { chargeRef?: string | null } = {}): Promise<PaymentEvent> {
    const tx = known.chargeRef ? await this.transaction(known.chargeRef) : undefined;
    if (!tx) return { providerRef, status: 'pending', occurredAt: this.now(), raw: null };
    if (tx.revocationDate !== undefined) return { providerRef, chargeRef: String(tx.transactionId), status: 'refunded', occurredAt: this.now(), raw: tx };
    return { ...this.purchaseEvent(tx), providerRef, raw: tx };
  }

  /** One notification as an event, or null for a type this driver does not read. */
  private mapNotification(type: string, subtype: string | undefined, tx: Json, eventId: string): PaymentEvent | null {
    const base = { eventId, occurredAt: this.now(), raw: tx };
    const original = str(tx.originalTransactionId);
    const expires = typeof tx.expiresDate === 'number' ? new Date(tx.expiresDate) : undefined;
    const update = (state: SubscriptionUpdate['state'], extra: Partial<SubscriptionUpdate> = {}): PaymentEvent | null =>
      original ? { ...base, subscription: { ref: original, state, ...(expires ? { periodEnd: expires } : {}), ...extra } } : null;
    switch (type) {
      case 'ONE_TIME_CHARGE':
      case 'SUBSCRIBED':
      case 'DID_RENEW':
        // A late delivery of a period that is over grants nothing.
        if (this.lapsed(tx)) return null;
        return { ...this.purchaseEvent(tx), ...base };
      case 'REFUND':
      case 'REVOKE':
        return { ...base, chargeRef: String(tx.transactionId), status: 'refunded' };
      case 'DID_CHANGE_RENEWAL_STATUS':
        if (subtype === 'AUTO_RENEW_DISABLED') return update('canceled', { cancelAtPeriodEnd: true });
        if (subtype === 'AUTO_RENEW_ENABLED') return update('active', { cancelAtPeriodEnd: false });
        return null;
      case 'DID_FAIL_TO_RENEW':
        // In a grace period the buyer keeps access while Apple tries again.
        return subtype === 'GRACE_PERIOD' ? null : update('past_due');
      case 'EXPIRED':
        return update('canceled');
      default:
        return null;
    }
  }

  /**
   * A paid transaction: the payment of its `appAccountToken`, and a renewal when it is not the
   * first of its subscription. `price` is the storefront price, so it is only a record.
   */
  private purchaseEvent(tx: Json): Omit<PaymentEvent, 'raw'> {
    const providerRef = str(tx.appAccountToken)?.toLowerCase();
    const productId = str(tx.productId);
    const chargeRef = String(tx.transactionId);
    const amount = priceOf(tx);
    const subscription = tx.type === SUBSCRIPTION && str(tx.originalTransactionId);
    const trial = Boolean(subscription) && tx.offerDiscountType === FREE_TRIAL;
    const expires = typeof tx.expiresDate === 'number' ? new Date(tx.expiresDate) : undefined;
    return {
      ...(providerRef ? { providerRef } : {}),
      ...(productId ? { productId } : {}),
      chargeRef,
      status: 'succeeded',
      ...(amount ? { amount } : {}),
      ...(trial ? { trial: true } : {}),
      ...(subscription ? { subscription: { ref: tx.originalTransactionId as string, state: trial ? ('trialing' as const) : ('active' as const), ...(expires ? { periodEnd: expires } : {}) } } : {}),
      ...(subscription && tx.originalTransactionId !== tx.transactionId ? { renewal: true } : {}),
      occurredAt: typeof tx.purchaseDate === 'number' ? new Date(tx.purchaseDate) : this.now(),
    };
  }

  /** A subscription period that has ended, or that never said when it ends, grants nothing. */
  private lapsed(tx: Json): boolean {
    return tx.type === SUBSCRIPTION && (typeof tx.expiresDate !== 'number' || tx.expiresDate <= this.now().getTime());
  }

  /** The transaction that Apple holds for an id, or undefined when no environment knows it. */
  private async transaction(id: string): Promise<Json | undefined> {
    const bases = this.cfg.environment === 'both' ? APP_STORE_API_URLS : this.cfg.environment === 'production' ? [APP_STORE_API_URLS[0]] : [APP_STORE_API_URLS[1]];
    const authorization = `Bearer ${this.token()}`;
    for (const base of bases) {
      let answer: Json;
      try {
        answer = await requestJson<Json>(this.fetchFn, {
          driver: this.name,
          operation: 'transaction.read',
          method: 'GET',
          url: `${base}/inApps/v1/transactions/${encodeURIComponent(id)}`,
          headers: { authorization },
          timeoutMs: this.cfg.timeoutMs,
        });
      } catch (error) {
        // 404: this environment does not hold the id. 400: no environment can.
        const status = error instanceof LaunchwrightError ? error.context?.status : undefined;
        if (status === 404 || status === 400) continue;
        throw error;
      }
      const signed = str(answer.signedTransactionInfo);
      // The answer came from Apple over TLS, so it is read, not verified.
      if (signed) return decodeJws(signed).payload;
    }
    return undefined;
  }

  /** The ES256 bearer token of the App Store Server API, scoped to the app by `bid`. */
  private token(): string {
    const nowS = Math.floor(this.now().getTime() / 1000);
    return signJwt(
      'ES256',
      { kid: this.cfg.keyId, typ: 'JWT' },
      { iss: this.cfg.issuerId, iat: nowS, exp: nowS + TOKEN_TTL_S, aud: 'appstoreconnect-v1', bid: this.cfg.bundleId },
      pemKey(this.cfg.privateKey),
    );
  }
}
