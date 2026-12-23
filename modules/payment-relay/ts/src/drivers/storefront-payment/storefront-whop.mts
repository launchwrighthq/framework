import {
  type CheckoutInput, currencyDecimals, type PaymentDriver, type RedirectCheckout, sameMoney,
  toMajor, toMinor, type WebhookHeaders, whopMoney, WhopPaymentDriver,
} from '@launchwrighthq/payments';
import { ProviderAdapter, requireEvidence, tagged, withTotals } from '../../services/provider-adapter.mts';
import type { CatalogueWrite, Inspection, MerchantScope, ProviderBinding, ProviderOffer, RelayEvent } from './contract.mts';

type Json = Record<string, any>;

function price(offer: ProviderOffer): number | undefined {
  const { amount } = offer;
  const digits = currencyDecimals(amount.currency);
  const decimal = Number(toMajor(amount.minor, digits));
  if (Number.isSafeInteger(Number(amount.minor)) && toMinor(String(decimal), digits) === amount.minor) return decimal;
  return undefined;
}

function matches(variant: Json, { amount, billing }: Pick<ProviderOffer, 'amount' | 'billing'>): boolean {
  const recurring = billing.kind === 'recurring';
  if (variant.billing_type !== (recurring ? 'renewal' : 'one_time') || variant.visibility !== 'hidden') return false;
  if (variant.deleted_at || variant.trial_period_days || variant.allow_multiple_quantity || variant.split_pay_required_payments > 1) return false;
  const charged = whopMoney(recurring ? variant.renewal_price : variant.initial_price, variant.currency);
  if (!charged || !sameMoney(charged, amount)) return false;
  if (!recurring) return true;
  const initial = whopMoney(variant.initial_price ?? 0, variant.currency);
  return initial?.minor === 0n && billing.unit === 'day' && billing.count === variant.billing_period;
}

function receipt(event: RelayEvent, row: Json): RelayEvent {
  const planRef = row.variant_id ?? row.variant?.id ?? row.plan?.id;
  const providerRef = row.checkout_configuration_id ?? row.checkout_configuration?.id;
  requireEvidence(!event.planRef || !planRef || event.planRef === planRef);
  requireEvidence(!event.providerRef || !providerRef || event.providerRef === providerRef);
  if (event.status === 'succeeded') {
    const paid = whopMoney(row.subtotal ?? row.total, row.currency);
    requireEvidence(row.status === 'paid' && paid && event.amount && sameMoney(paid, event.amount));
  }
  const gross = whopMoney(row.total, row.currency);
  const tax = whopMoney(row.tax?.amount ?? row.tax_amount, row.currency);
  if (row.tax?.amount != null && row.tax_amount != null) {
    const other = whopMoney(row.tax_amount, row.currency);
    requireEvidence(tax && other && sameMoney(tax, other));
  }
  const net = whopMoney(row.net_amount, row.currency);
  const taggedEvent = tagged(event, row.metadata, row.payment?.metadata, row.membership?.metadata);
  return withTotals({ ...taggedEvent, ...(planRef ? { planRef } : {}) }, gross, tax, net);
}

export class WhopStorefrontPayment extends ProviderAdapter<WhopPaymentDriver> {
  readonly limits = { currencies: ['USD'], intervals: { day: 365 } };

  constructor(payment: PaymentDriver, scope: MerchantScope) {
    requireEvidence(payment instanceof WhopPaymentDriver);
    super('storefront-whop', payment, scope, scope.environment === 'production' ? 'whop.com' : 'sandbox.whop.com');
  }

  async checkAccount(): Promise<void> {
    const actual = await this.payment.merchantIdentity();
    requireEvidence(actual.account === this.scope.account && actual.environment === this.scope.environment);
  }

  lookupBinding(offer: ProviderOffer, candidate?: ProviderBinding) {
    return this.recoverBinding(offer, cursor => this.payment.cataloguePage(cursor), candidate);
  }

  override async fetchStatus(providerRef: string): Promise<RelayEvent> {
    const event = await this.payment.fetchStatus(providerRef);
    return event.raw ? receipt(event, event.raw as Json) : event;
  }

  private owns(row: Json): boolean {
    const owners = [row.account?.id, row.account_id].filter(v => !!v);
    return owners.length > 0 && owners.every(v => v === this.scope.account);
  }

  private ownsProduct(product: Json, offer: ProviderOffer): boolean {
    return this.owns(product) && product.visibility === 'hidden' && !product.deleted_at
      && product.metadata?.relay_installation_id === this.scope.installation && product.metadata.relay_product === offer.productKey;
  }

  async inspectOffer(offer: ProviderOffer, binding?: ProviderBinding): Promise<Inspection> {
    if (!this.accepts(offer) || price(offer) === undefined) return 'blocked';
    if (!binding) return 'create';
    const product = await this.payment.readResource('products', binding.productRef);
    const variant = await this.payment.readResource('variants', binding.planRef);
    if (!this.ownsProduct(product, offer)) return 'blocked';
    if (!this.owns(variant) || (variant.product?.id ?? variant.product_id) !== product.id) return 'blocked';
    if (!matches(variant, offer) || variant.metadata?.relay_installation_id !== this.scope.installation
      || variant.metadata?.relay_revision !== offer.revision || variant.metadata?.relay_product !== offer.productKey) return 'blocked';
    return product.title === offer.title && variant.title === offer.title ? 'keep' : 'rename';
  }

  async ensureBinding(offer: ProviderOffer, execute: CatalogueWrite | string, existing?: ProviderBinding, productRef?: string): Promise<ProviderBinding> {
    const { title, billing } = offer;
    const metadata = { relay_installation_id: this.scope.installation, relay_product: offer.productKey };
    const value = price(offer);
    const terms = billing.kind === 'recurring'
      ? { billing_type: 'renewal', initial_price: 0, renewal_price: value, billing_period: billing.count }
      : { billing_type: 'one_time', initial_price: value };
    return this.registerBinding(offer, execute, existing, productRef, {
      products: cursor => this.payment.cataloguePage(cursor, 'products'),
      createProduct: key => this.payment.writeCatalogue('products', { title, visibility: 'hidden', metadata }, key),
      productTitle: async id => {
        const product = await this.payment.readResource('products', id);
        requireEvidence(this.ownsProduct(product, offer));
        return product.title;
      },
      renameProduct: (key, id) => this.payment.writeCatalogue('products', { title }, key, id),
      createPlan: (key, product) => this.payment.writeCatalogue('variants', {
        ...terms, currency: offer.amount.currency.toLowerCase(), title, product_id: product, visibility: 'hidden',
        metadata: { ...metadata, relay_revision: offer.revision },
      }, key),
      renamePlan: (key, id) => this.payment.writeCatalogue('variants', { title }, key, id),
    });
  }

  async verifyReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null> {
    const event = await this.payment.verifyWebhook(raw, headers, verifiedAt);
    if (!event) return null;
    const row = (event.raw as Json).data;
    return tagged(event, row.metadata, row.payment?.metadata, row.membership?.metadata);
  }

  async resolveReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null> {
    let event = await this.verifyReceipt(raw, headers, verifiedAt);
    if (!event) return null;
    event = receipt(event, (event.raw as Json).data);
    if (event.installation) return event;
    const linked = event.chargeRef ? await this.payment.readResource('payments', event.chargeRef) : undefined;
    if (linked) event = receipt(event, linked);
    const subscription = linked?.membership_id ?? linked?.membership?.id ?? event.subscription?.ref;
    if (subscription && !event.installation) {
      requireEvidence(!event.subscription || event.subscription.ref === subscription);
      const member = await this.payment.readResource('memberships', subscription);
      event = tagged(event, member.metadata, linked?.metadata, (event.raw as Json).data?.metadata);
    }
    return event;
  }

  async lookupOperation(input: CheckoutInput, candidate?: string, billing: ProviderOffer['billing'] = { kind: 'one_time' }): Promise<RedirectCheckout | null> {
    if (!candidate) return null;
    const row = await this.payment.readResource('checkout_configurations', candidate);
    this.verifyCandidate(input, row.metadata);
    requireEvidence(this.owns(row) && input.planRef && (row.variant?.id ?? row.variant_id) === input.planRef);
    requireEvidence(row.redirect_url && row.redirect_url === input.returnUrls?.success);
    const variant = await this.payment.readResource('variants', input.planRef);
    requireEvidence(this.owns(variant) && matches(variant, { amount: input.amount, billing }));
    requireEvidence(variant.metadata?.relay_installation_id === this.scope.installation);
    return this.checked({ kind: 'redirect', providerRef: candidate, url: row.purchase_url });
  }
}
