import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import type { CheckoutInput, Money, PaymentDriver, RedirectCheckout, WebhookHeaders } from '@launchwrighthq/payments';
import {
  type Inspection, type MerchantScope, type ProviderBinding, type ProviderOffer, type RelayEvent,
  STOREFRONT_PAYMENT_CAPABILITIES, STOREFRONT_PAYMENT_SPEC_VERSION, type StorefrontPayment,
  type StorefrontPaymentLimits,
} from '../drivers/storefront-payment/contract.mts';

export function requireEvidence(valid: unknown): asserts valid {
  if (!valid) throw new LaunchwrightError('payment-relay.evidence', 'Provider evidence does not match the saved operation.');
}

export function tagged(event: RelayEvent, ...sources: Array<Record<string, unknown> | undefined>): RelayEvent {
  sources.push({ relay_installation_id: event.installation, relay_checkout_id: event.checkoutId });
  const values = (key: string) => {
    const entries = sources.map(source => source?.[key]).filter(v => v !== undefined);
    requireEvidence(entries.every(v => typeof v === 'string' && v && v === entries[0]));
    return entries[0] as string | undefined;
  };
  const installation = values('relay_installation_id');
  const checkoutId = values('relay_checkout_id');
  const orderId = values('order_id');
  requireEvidence(!orderId || !event.orderId || event.orderId === orderId);
  return { ...event, ...(installation ? { installation } : {}), ...(checkoutId ? { checkoutId } : {}), ...(orderId ? { orderId } : {}) };
}

export function withTotals(event: RelayEvent, gross?: Money, tax?: Money, net?: Money): RelayEvent {
  if (!gross || event.status !== 'succeeded') return event;
  const amount = event.amount;
  requireEvidence(amount && gross.currency === amount.currency && gross.minor >= amount.minor);
  const included = tax ?? { currency: amount.currency, minor: gross.minor - amount.minor };
  requireEvidence(included.currency === amount.currency && included.minor === gross.minor - amount.minor);
  requireEvidence(!net || net.currency === amount.currency);
  return { ...event, gross, tax: included, ...(net ? { net } : {}) };
}

export abstract class ProviderAdapter<D extends PaymentDriver> extends BaseDriver implements StorefrontPayment {
  constructor(name: string, readonly payment: D, protected readonly scope: MerchantScope, private readonly host: string) {
    super(name, STOREFRONT_PAYMENT_SPEC_VERSION, [...STOREFRONT_PAYMENT_CAPABILITIES]);
  }

  abstract checkAccount(): Promise<void>;
  abstract readonly limits: StorefrontPaymentLimits;

  protected accepts({ amount, billing }: Pick<ProviderOffer, 'amount' | 'billing'>): boolean {
    const { currencies, intervals, maximumMinor } = this.limits;
    if (amount.minor <= 0n || (maximumMinor && amount.minor > maximumMinor)) return false;
    if (!/^[A-Z]{3}$/.test(amount.currency) || (currencies && !currencies.includes(amount.currency))) return false;
    return billing.kind === 'one_time' || (Number.isSafeInteger(billing.count) && billing.count > 0 && billing.count <= (intervals[billing.unit] ?? 0));
  }

  async fetchStatus(providerRef: string): Promise<RelayEvent> {
    return this.payment.fetchStatus(providerRef);
  }
  abstract inspectOffer(offer: ProviderOffer, binding?: ProviderBinding): Promise<Inspection>;
  abstract lookupBinding(offer: ProviderOffer, candidate?: ProviderBinding): Promise<ProviderBinding | null>;
  abstract ensureBinding(offer: ProviderOffer, operationId: string, existing?: ProviderBinding, productRef?: string): Promise<ProviderBinding>;
  abstract lookupOperation(input: CheckoutInput, candidate?: string, billing?: ProviderOffer['billing']): Promise<RedirectCheckout | null>;
  abstract verifyReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null>;
  abstract resolveReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null>;

  /** Search the whole catalogue. A missing entry cannot prove that a write failed. */
  protected async recoverBinding(
    offer: ProviderOffer,
    page: (cursor?: string) => Promise<{ items: Record<string, any>[]; next: string | undefined }>,
    candidate?: ProviderBinding,
  ): Promise<ProviderBinding | null> {
    if (candidate) {
      requireEvidence(await this.inspectOffer(offer, candidate) === 'keep');
      return candidate;
    }
    let cursor: string | undefined;
    const seen = new Set<string>();
    let found: ProviderBinding | null = null;
    do {
      const { items, next } = await page(cursor);
      for (const item of items) {
        const meta = item.metadata;
        if (meta?.relay_installation_id !== this.scope.installation || meta.relay_product !== offer.productKey || meta.relay_revision !== offer.revision) continue;
        const product = item.product?.id ?? item.product_id ?? item.product;
        requireEvidence(typeof item.id === 'string' && item.id && typeof product === 'string' && product);
        requireEvidence(!found || (found.planRef === item.id && found.productRef === product));
        found = { productRef: product, planRef: item.id };
      }
      if (next) {
        requireEvidence(!seen.has(next));
        seen.add(next);
      }
      cursor = next;
    } while (cursor);
    if (found) requireEvidence(await this.inspectOffer(offer, found) === 'keep');
    return found;
  }

  protected checked(result: RedirectCheckout): RedirectCheckout {
    requireEvidence(result.providerRef && URL.canParse(result.url));
    const url = new URL(result.url);
    requireEvidence(url.origin === 'https://' + this.host && !url.username && !url.password);
    return result;
  }

  protected verifyCandidate(input: CheckoutInput, metadata: Record<string, unknown> | undefined): void {
    requireEvidence(metadata && metadata.order_id === input.orderId && metadata.relay_installation_id === this.scope.installation);
    requireEvidence(metadata.relay_checkout_id && metadata.relay_checkout_id === input.metadata?.relay_checkout_id);
    requireEvidence(metadata.relay_operation_id === input.idempotencyKey);
  }

  async checkout(input: CheckoutInput, billing: ProviderOffer['billing'] = { kind: 'one_time' }): Promise<RedirectCheckout> {
    requireEvidence(this.accepts({ amount: input.amount, billing }));
    requireEvidence(input.planRef && input.ui !== 'embed' && input.returnUrls && input.metadata?.relay_checkout_id);
    requireEvidence(input.metadata.relay_installation_id === this.scope.installation);
    requireEvidence(!input.method || input.method === 'card');
    const req = { ...input, metadata: { ...input.metadata, relay_operation_id: input.idempotencyKey } };
    const result = billing.kind === 'recurring'
      ? await this.payment.createSubscription?.({ ...req, periodDays: billing.count })
      : await this.payment.createCheckout(req);
    requireEvidence(result?.kind === 'redirect');
    return this.checked(result);
  }
}
