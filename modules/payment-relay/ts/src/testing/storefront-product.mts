import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { STOREFRONT_PRODUCT_SPEC_VERSION, type StorefrontProduct, type StorefrontProductDriver } from '../drivers/storefront-product/contract.mts';

export function storefrontProductContract(kit: { product: StorefrontProduct; consumer: string }) {
  const { product, consumer } = kit;
  const scope = { consumer, registered: [product], buyer: 'buyer', tenantId: 'tenant', attempt: 'order', returnUrl: 'https://store.example.test/' };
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
          const consent = { phase: 'review', terms: plan } as const;
          expect(await driver.quote({ ...scope, product: product.key, plan: plan.key, consent })).toEqual({ product, plan });
        }
      },
    },
    {
      name: 'refuses a plan outside the catalogue',
      async run(driver) {
        const consent = { phase: 'review', terms: product.plans[0]! } as const;
        await expect(driver.quote({ ...scope, product: product.key, plan: '', consent })).rejects.toMatchObject({ code: 'payment-relay.offer.missing' });
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/storefront-product.cases.json') });
}
