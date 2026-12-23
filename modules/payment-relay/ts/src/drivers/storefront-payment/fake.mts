import { isDeepStrictEqual } from 'node:util';
import { FakePaymentDriver, type CheckoutInput, type PaymentDriver, type RedirectCheckout, type WebhookHeaders } from '@launchwrighthq/payments';
import { catalogueWriter, ProviderAdapter, requireEvidence } from '../../services/provider-adapter.mts';
import type { CatalogueWrite, Inspection, MerchantScope, ProviderBinding, ProviderOffer, RelayEvent } from './contract.mts';

export class FakeStorefrontPayment extends ProviderAdapter<FakePaymentDriver> {
  private readonly products = new Map<string, { id: string; title: string }>();
  private readonly bindings = new Map<string, { offer: ProviderOffer; binding: ProviderBinding }>();
  readonly limits = { intervals: { day: 3650, week: 520, month: 120, year: 10 } };

  constructor(payment: PaymentDriver = new FakePaymentDriver(), scope: MerchantScope = { account: 'fake', environment: 'sandbox', installation: 'fake' }) {
    requireEvidence(payment instanceof FakePaymentDriver && scope.environment === 'sandbox');
    super('fake', payment, scope, 'pay.fake.test');
  }

  async checkAccount(): Promise<void> {
    requireEvidence(this.scope.account);
  }

  async inspectOffer(offer: ProviderOffer, binding?: ProviderBinding): Promise<Inspection> {
    if (!this.accepts(offer)) return 'blocked';
    if (!binding) return 'create';
    const saved = this.bindings.get(offer.revision);
    if (saved) {
      if (saved.offer.productKey !== offer.productKey || saved.offer.amount.minor !== offer.amount.minor
        || saved.offer.amount.currency !== offer.amount.currency || saved.binding.productRef !== binding.productRef
        || saved.binding.planRef !== binding.planRef || !isDeepStrictEqual(saved.offer.billing, offer.billing)) return 'blocked';
      const current = this.products.get(offer.productKey);
      return saved.offer.title === offer.title && (!current || current.title === offer.title) ? 'keep' : 'rename';
    }
    return binding.planRef === 'plan_' + offer.revision && binding.productRef === 'product_' + offer.productKey ? 'keep' : 'blocked';
  }

  async lookupBinding(offer: ProviderOffer, candidate?: ProviderBinding) {
    const saved = this.bindings.get(offer.revision);
    if (!saved) return null;
    const state = await this.inspectOffer(offer, candidate ?? saved.binding);
    requireEvidence(candidate ? state === 'keep' : state !== 'blocked');
    return saved.binding;
  }

  async ensureBinding(offer: ProviderOffer, execute: CatalogueWrite | string, existing?: ProviderBinding, productRef?: string): Promise<ProviderBinding> {
    const action = await this.inspectOffer(offer, existing);
    requireEvidence(action !== 'blocked');
    if (existing && action === 'keep') return existing;
    const write = catalogueWriter(execute);
    const product = existing?.productRef ?? productRef ?? await write('product', async () => {
      const id = 'product_' + offer.productKey;
      this.products.set(offer.productKey, { id, title: offer.title });
      return id;
    }, async () => this.products.get(offer.productKey)?.id ?? null);
    const current = this.products.get(offer.productKey);
    if (current && current.title !== offer.title) {
      await write('rename_product', async () => {
        current.title = offer.title;
        return product;
      }, async () => current.title === offer.title ? product : null);
    }
    const save = async () => {
      const binding = { productRef: product, planRef: 'plan_' + offer.revision };
      this.bindings.set(offer.revision, structuredClone({ binding, offer }));
      return binding.planRef;
    };
    const planRef = await write(existing ? 'rename_plan' : 'plan', save, async () => {
      const found = await this.lookupBinding(offer);
      if (existing && found && await this.inspectOffer(offer, found) !== 'keep') return null;
      return found?.planRef ?? null;
    });
    return { productRef: product, planRef };
  }

  async verifyReceipt(raw: Uint8Array, headers: WebhookHeaders): Promise<RelayEvent | null> {
    const event = await this.payment.verifyWebhook(raw, headers);
    if (!event) return null;
    const saved = event.providerRef ? this.payment.checkouts.get(event.providerRef) : undefined;
    const checkoutId = saved?.input.metadata?.relay_checkout_id;
    return { ...event, installation: this.scope.installation, ...(checkoutId ? { checkoutId } : {}), ...(saved?.input.planRef ? { planRef: saved.input.planRef } : {}) };
  }

  async resolveReceipt(raw: Uint8Array, headers: WebhookHeaders): Promise<RelayEvent | null> {
    return this.verifyReceipt(raw, headers);
  }

  async lookupOperation(input: CheckoutInput, candidate?: string, billing: ProviderOffer['billing'] = { kind: 'one_time' }): Promise<RedirectCheckout | null> {
    const saved = this.payment.checkouts.get(candidate ?? ('fake_' + input.idempotencyKey));
    if (!saved) return null;
    this.verifyCandidate(input, { ...saved.input.metadata, order_id: saved.input.orderId });
    const binding = [...this.bindings.values()].find(item => item.binding.planRef === input.planRef);
    requireEvidence(!binding || isDeepStrictEqual(binding.offer.billing, billing));
    requireEvidence(saved.input.amount.minor === input.amount.minor && saved.input.amount.currency === input.amount.currency);
    requireEvidence(saved.input.planRef === input.planRef && saved.input.returnUrls?.success === input.returnUrls?.success && saved.result.kind === 'redirect');
    return this.checked(saved.result);
  }
}
