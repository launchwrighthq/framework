import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { STOREFRONT_PRODUCT_SPEC_VERSION, type StorefrontProduct, type StorefrontProductDriver } from '../drivers/storefront-product/contract.mts';

export function storefrontProductContract(kit: { product: StorefrontProduct; consumer: string }) {
  const { product, consumer } = kit;
  const scope = { consumer, registered: [product] };
  return defineContract<StorefrontProductDriver>('storefront-product', STOREFRONT_PRODUCT_SPEC_VERSION, [
    {
      name: 'declares how it obtains the catalogue',
      run(driver) {
        expect(driver.supports(driver.describe().mode)).toBe(true);
      },
    },
    {
      name: 'quotes the exact terms of an available plan',
      async run(driver) {
        const offers = await driver.offers(scope);
        expect(offers).toContainEqual(product);
        for (const plan of product.plans) {
          expect(await driver.quote({ ...scope, product: product.key, plan: plan.key })).toEqual({ product, plan });
        }
      },
    },
    {
      name: 'refuses a plan outside the catalogue',
      async run(driver) {
        await expect(driver.quote({ ...scope, product: product.key, plan: '' })).rejects.toMatchObject({ code: 'payment-relay.offer.missing' });
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/storefront-product.cases.json') });
}
