import {
  type CheckoutInput, money, type PaymentDriver, type RedirectCheckout, StripePaymentDriver, type WebhookHeaders,
} from '@launchwrighthq/payments';
import { ProviderAdapter, requireEvidence, tagged, withTotals } from '../../services/provider-adapter.mts';
import type { CatalogueWrite, Inspection, MerchantScope, ProviderBinding, ProviderOffer, RelayEvent } from './contract.mts';

type Json = Record<string, any>;

function receipt(event: RelayEvent, phase: 'intake' | 'settlement' = 'settlement'): RelayEvent {
  const body = event.raw as Json;
  const object = body.data?.object ?? body;
  const invoice = body.resolvedInvoice ?? (body.type === 'invoice.paid' ? object : undefined);
  const meta = invoice?.parent?.subscription_details?.metadata ?? invoice?.subscription_details?.metadata;
  const taggedEvent = tagged(event, object.metadata, meta, object.payment_intent?.metadata);
  if (phase === 'intake' || event.status !== 'succeeded') return taggedEvent;
  const data = invoice ?? object;
  const planRef = event.subscription?.planRef ?? data.line_items?.data?.[0]?.price?.id;
  const gross = money(data.currency, invoice ? invoice.amount_paid : data.amount_total);
  const subtotal = money(data.currency, invoice ? invoice.subtotal : (data.amount_subtotal ?? data.amount_total));
  const tax = invoice
    ? invoice.total_taxes?.reduce((sum: number, entry: Json) => sum + entry.amount, 0)
    : data.total_details?.amount_tax;
  return withTotals({ ...taggedEvent, amount: subtotal, ...(planRef ? { planRef } : {}) }, gross, tax == null ? undefined : money(data.currency, tax));
}

export class StripeStorefrontPayment extends ProviderAdapter<StripePaymentDriver> {
  readonly limits = { maximumMinor: 99_999_999n, intervals: { day: 1095, week: 156, month: 36, year: 3 } };

  constructor(payment: PaymentDriver, scope: MerchantScope) {
    requireEvidence(payment instanceof StripePaymentDriver);
    super('storefront-stripe', payment, scope, 'checkout.stripe.com');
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
    requireEvidence(this.owns(event.raw as Json));
    return receipt(event);
  }

  private owns(item: Json): boolean {
    return item.livemode === (this.scope.environment === 'production') && item.metadata?.relay_installation_id === this.scope.installation;
  }

  async inspectOffer(offer: ProviderOffer, binding?: ProviderBinding): Promise<Inspection> {
    if (!this.accepts(offer)) return 'blocked';
    if (!binding) return 'create';
    const product = await this.payment.readResource('products', binding.productRef);
    const price = await this.payment.readResource('prices', binding.planRef);
    if (!this.owns(product) || !this.owns(price) || !product.active || !price.active) return 'blocked';
    if (product.metadata.relay_product !== offer.productKey || price.metadata.relay_product !== offer.productKey) return 'blocked';
    if (price.metadata.relay_revision !== offer.revision || price.product !== product.id) return 'blocked';
    if (price.transform_quantity || price.custom_unit_amount || price.tiers_mode || price.recurring?.trial_period_days) return 'blocked';
    if (price.currency !== offer.amount.currency.toLowerCase() || String(price.unit_amount) !== offer.amount.minor.toString()) return 'blocked';
    const { billing } = offer;
    if (billing.kind === 'recurring') {
      if (price.recurring?.interval !== billing.unit || price.recurring.interval_count !== billing.count || price.recurring.usage_type === 'metered') return 'blocked';
    } else if (price.recurring) return 'blocked';
    return product.name === offer.title ? 'keep' : 'rename';
  }

  async ensureBinding(offer: ProviderOffer, execute: CatalogueWrite | string, existing?: ProviderBinding, productRef?: string): Promise<ProviderBinding> {
    const { title, billing, amount } = offer;
    const metadata = { relay_installation_id: this.scope.installation, relay_product: offer.productKey };
    return this.registerBinding(offer, execute, existing, productRef, {
      products: cursor => this.payment.cataloguePage(cursor, 'products'),
      createProduct: key => this.payment.writeCatalogue('products', { name: title, metadata }, key),
      productTitle: async id => {
        const product = await this.payment.readResource('products', id);
        requireEvidence(this.owns(product) && product.active && product.metadata.relay_product === offer.productKey);
        return product.name;
      },
      renameProduct: (key, id) => this.payment.writeCatalogue('products', { name: title }, key, id),
      createPlan: (key, product) => this.payment.writeCatalogue('prices', {
        product, unit_amount: amount.minor.toString(), currency: amount.currency.toLowerCase(),
        metadata: { ...metadata, relay_revision: offer.revision },
        ...(billing.kind === 'recurring' ? { recurring: { interval: billing.unit, interval_count: billing.count } } : {}),
      }, key),
    });
  }

  async verifyReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null> {
    const event = this.payment.verifyReceipt(raw, headers, verifiedAt);
    if (!event) return null;
    const body = event.raw as Json;
    requireEvidence(body.livemode === (this.scope.environment === 'production') && (!body.account || body.account === this.scope.account));
    return receipt(event, 'intake');
  }

  async resolveReceipt(raw: Uint8Array, headers: WebhookHeaders, verifiedAt?: Date): Promise<RelayEvent | null> {
    const local = await this.verifyReceipt(raw, headers, verifiedAt);
    if (!local || (local.installation && local.installation !== this.scope.installation)) return local;
    const event = await this.payment.verifyWebhook(raw, headers, verifiedAt);
    if (!event) return null;
    const result = receipt(event);
    if (!result.installation && result.chargeRef) {
      const intent = await this.payment.readResource('payment_intents', result.chargeRef);
      requireEvidence(intent.livemode === (this.scope.environment === 'production'));
      return tagged(result, intent.metadata, (event.raw as Json).data.object.metadata);
    }
    return result;
  }

  async lookupOperation(input: CheckoutInput, candidate?: string, billing: ProviderOffer['billing'] = { kind: 'one_time' }, saved?: RedirectCheckout): Promise<RedirectCheckout | null> {
    if (!candidate) return null;
    const row = await this.payment.readResource('checkout/sessions', candidate);
    const lines = row.line_items;
    this.verifyCandidate(input, row.metadata);
    requireEvidence(this.owns(row) && row.client_reference_id === input.orderId);
    requireEvidence(row.success_url && row.success_url === input.returnUrls?.success && row.cancel_url === input.returnUrls?.cancel);
    requireEvidence(lines && !lines.has_more && lines.data?.length === 1 && lines.data[0].quantity === 1);
    requireEvidence(input.planRef && lines.data[0].price?.id === input.planRef);
    const recurring = lines.data[0].price.recurring;
    if (billing.kind === 'recurring') {
      requireEvidence(row.mode === 'subscription' && recurring?.interval === billing.unit && recurring.interval_count === billing.count);
    } else requireEvidence(row.mode === 'payment' && !recurring);
    requireEvidence(String(row.amount_subtotal) === input.amount.minor.toString() && row.currency === input.amount.currency.toLowerCase());
    // Stripe removes the hosted URL on completion. Only a previously bound session can use its saved URL.
    if (row.status === 'complete') {
      requireEvidence(row.payment_status === 'paid' && saved?.providerRef === candidate);
      return this.checked(saved);
    }
    requireEvidence(row.status === 'open');
    return this.checked({ kind: 'redirect', providerRef: candidate, url: row.url });
  }
}
