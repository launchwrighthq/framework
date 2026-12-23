import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import type { CheckoutInput, Money, PaymentDriver, RedirectCheckout, WebhookHeaders } from '@launchwrighthq/payments';
import {
  type CatalogueWrite, type Inspection, type MerchantScope, type ProviderBinding, type ProviderOffer, type RelayEvent,
  STOREFRONT_PAYMENT_CAPABILITIES, STOREFRONT_PAYMENT_SPEC_VERSION, type StorefrontPayment,
  type StorefrontPaymentLimits,
} from '../drivers/storefront-payment/contract.mts';

export function requireEvidence(valid: unknown): asserts valid {
  if (!valid) throw new LaunchwrightError('payment-relay.evidence', 'Provider evidence does not match the saved operation.', { context: { status: 409 } });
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
  if (event.status !== 'succeeded') return event;
  const amount = event.amount;
  requireEvidence(amount && gross && gross.currency === amount.currency && gross.minor >= amount.minor);
  const included = tax ?? { currency: amount.currency, minor: 0n };
  requireEvidence(included.currency === amount.currency && included.minor === gross.minor - amount.minor);
  requireEvidence(!net || net.currency === amount.currency);
  return { ...event, gross, tax: included, ...(net ? { net } : {}) };
}

type CataloguePage = (cursor?: string) => Promise<{ items: Record<string, any>[]; next: string | undefined }>;

interface CatalogueSteps {
  products: CataloguePage;
  createProduct(key: string): Promise<string>;
  productTitle(id: string): Promise<string>;
  renameProduct(key: string, id: string): Promise<string>;
  createPlan(key: string, product: string): Promise<string>;
  renamePlan?(key: string, id: string): Promise<string>;
}

export function catalogueWriter(execute: CatalogueWrite | string): CatalogueWrite {
  return typeof execute === 'string' ? (step, send) => send(execute + ':' + step) : execute;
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
  abstract ensureBinding(offer: ProviderOffer, execute: CatalogueWrite | string, existing?: ProviderBinding, productRef?: string): Promise<ProviderBinding>;
  abstract lookupOperation(input: CheckoutInput, candidate?: string, billing?: ProviderOffer['billing']): Promise<RedirectCheckout | null>;
  abstract verifyReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null>;
  abstract resolveReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null>;

  /** Search the whole catalogue. A missing entry cannot prove that a write failed. */
  private async findObject(offer: ProviderOffer, page: CataloguePage, kind: 'product' | 'plan') {
    let cursor: string | undefined;
    const seen = new Set<string>();
    let found: Record<string, any> | null = null;
    do {
      const { items, next } = await page(cursor);
      for (const item of items) {
        const meta = item.metadata;
        if (meta?.relay_installation_id !== this.scope.installation || meta.relay_product !== offer.productKey) continue;
        if (kind === 'plan' && meta.relay_revision !== offer.revision) continue;
        requireEvidence(typeof item.id === 'string' && item.id && (!found || found.id === item.id));
        found = item;
      }
      if (next) {
        requireEvidence(!seen.has(next));
        seen.add(next);
      }
      cursor = next;
    } while (cursor);
    return found;
  }

  protected async recoverBinding(offer: ProviderOffer, page: CataloguePage, candidate?: ProviderBinding): Promise<ProviderBinding | null> {
    if (candidate) {
      requireEvidence(await this.inspectOffer(offer, candidate) === 'keep');
      return candidate;
    }
    const item = await this.findObject(offer, page, 'plan');
    if (!item) return null;
    const productRef = item.product?.id ?? item.product_id ?? item.product;
    requireEvidence(typeof productRef === 'string' && productRef);
    const binding = { productRef, planRef: String(item.id) };
    requireEvidence(await this.inspectOffer(offer, binding) !== 'blocked');
    return binding;
  }

  protected async registerBinding(
    offer: ProviderOffer, execute: CatalogueWrite | string, existing: ProviderBinding | undefined,
    previousProduct: string | undefined, steps: CatalogueSteps,
  ): Promise<ProviderBinding> {
    const action = await this.inspectOffer(offer, existing);
    requireEvidence(action !== 'blocked');
    if (existing && action === 'keep') return existing;
    const write = catalogueWriter(execute);
    const productRef = existing?.productRef ?? previousProduct ?? await write('product', steps.createProduct, async () => {
      const product = await this.findObject(offer, steps.products, 'product');
      if (!product) return null;
      await steps.productTitle(product.id);
      return String(product.id);
    });
    if (await steps.productTitle(productRef) !== offer.title) {
      await write('rename_product', key => steps.renameProduct(key, productRef),
        async () => await steps.productTitle(productRef) === offer.title ? productRef : null);
      requireEvidence(await steps.productTitle(productRef) === offer.title);
    }
    const planRef = existing?.planRef ?? await write('plan', key => steps.createPlan(key, productRef), async () => {
      const found = await this.lookupBinding(offer);
      requireEvidence(!found || found.productRef === productRef);
      return found?.planRef ?? null;
    });
    const result = { productRef, planRef };
    const state = await this.inspectOffer(offer, result);
    if (state === 'rename' && steps.renamePlan) {
      const rename = steps.renamePlan;
      await write('rename_plan', key => rename(key, planRef),
        async () => await this.inspectOffer(offer, result) === 'keep' ? planRef : null);
      requireEvidence(await this.inspectOffer(offer, result) === 'keep');
    } else requireEvidence(state === 'keep');
    return result;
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
