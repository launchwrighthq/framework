import { isDeepStrictEqual } from 'node:util';
import type { Db } from '@launchwrighthq/db';
import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import {
  catalogueSchema, type OfferScope, type ProductClaim, type ProductDelivery, type ProductSelection,
  STOREFRONT_PRODUCT_SPEC_VERSION, type StorefrontProduct, type StorefrontProductDriver,
} from './contract.mts';

export abstract class ProductDriver extends BaseDriver implements StorefrontProductDriver {
  constructor(name: string, private readonly mode: 'catalogue' | 'consumer') {
    super(name, STOREFRONT_PRODUCT_SPEC_VERSION, [mode]);
  }

  describe() {
    return { mode: this.mode };
  }

  abstract offers(scope: OfferScope): Promise<readonly StorefrontProduct[]>;

  async quote(input: ProductSelection) {
    if (!input.buyer || !input.tenantId || !input.attempt || !input.returnUrl) {
      throw new LaunchwrightError('payment-relay.quote.invalid', 'A quote needs the owner, buyer, attempt and return.');
    }
    const product = (await this.offers(input)).find((p) => p.key === input.product);
    const plan = product?.plans.find((p) => p.key === input.plan);
    if (!product || !plan) throw new LaunchwrightError('payment-relay.offer.missing', 'This plan is unavailable.');
    return { product, plan };
  }

  async claim(input: ProductClaim, _opts: { tx: Db }): Promise<void> {
    if (!input.checkoutId || input.consent.phase !== 'accepted') throw new LaunchwrightError('payment-relay.claim.invalid', 'A claim needs a checkout and accepted terms.');
    const { plan } = await this.quote(input);
    if (!isDeepStrictEqual(plan, input.consent.terms)) throw new LaunchwrightError('payment-relay.price_changed', 'Review the current offer.');
  }

  async deliver(input: ProductDelivery, _opts: { tx: Db }): Promise<void> {
    if (!input.checkoutId || !input.eventId || !input.consumer) {
      throw new LaunchwrightError('payment-relay.delivery.invalid', 'A delivery needs an owner, checkout and event.');
    }
  }
}

export class CatalogueProductDriver extends ProductDriver {
  private readonly products: StorefrontProduct[];

  constructor(config: { catalogue?: readonly StorefrontProduct[] } = {}, name = 'catalogue') {
    super(name, 'catalogue');
    this.products = catalogueSchema.parse(config.catalogue ?? []);
  }

  async offers(_scope: OfferScope) {
    return structuredClone(this.products);
  }
}
