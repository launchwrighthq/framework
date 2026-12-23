import { describe, expect, it } from 'vitest';
import { CatalogueProductDriver } from '../../../../src/drivers/storefront-product/catalogue.mts';
import { ConsumerProductDriver } from '../../../../src/drivers/storefront-product/consumer.mts';
import { storefrontProductSchema } from '../../../../src/drivers/storefront-product/contract.mts';

const plan = { key: 'week', title: 'Weekly', currency: 'JPY', minor: '1200', billing: { kind: 'recurring', unit: 'week', count: 1 } } as const;
const product = { key: 'subscription', title: 'Subscription', plans: [plan] };
const scope = {
  consumer: 'client', product: product.key, plan: plan.key, buyer: 'buyer', tenantId: 'tenant', attempt: 'order',
  returnUrl: 'https://store.example.test/', consent: { phase: 'review' as const, terms: plan },
};
describe('CatalogueProductDriver', () => {
  it('uses the configured price even with another registered price', async () => {
    const driver = new CatalogueProductDriver({ catalogue: [product] });
    const registered = [{ ...product, plans: [{ ...plan, minor: '1' }] }];
    const quote = await driver.quote({ ...scope, registered });
    expect(quote.plan).toEqual(plan);
    quote.plan.minor = '0';
    expect((await driver.quote(scope)).plan).toEqual(plan);
  });
  it('rejects duplicate product and plan keys', () => {
    expect(() => new CatalogueProductDriver({ catalogue: [product, product] })).toThrow();
    expect(storefrontProductSchema.safeParse({ ...product, plans: [plan, plan] }).success).toBe(false);
  });
  it.each(['//other.test', '/%2fother', '/store/../redirect', '/bad?url=other', '/bad#part'])('refuses unsafe return path %s', (returnPath) => {
    expect(storefrontProductSchema.safeParse({ ...product, returnPath }).success).toBe(false);
  });
  it.each(['0', '-1', '1.2', '1e10'])('rejects a malformed price %s', (minor) => {
    expect(storefrontProductSchema.safeParse({ ...product, plans: [{ ...plan, minor }] }).success).toBe(false);
  });
});

describe('ConsumerProductDriver', () => {
  it('limits registered offers to authorized consumers', async () => {
    const driver = new ConsumerProductDriver({ consumers: [scope.consumer] });
    await expect(driver.offers({ consumer: 'another', registered: [product] })).rejects.toMatchObject({ code: 'payment-relay.consumer.denied' });
    await expect(driver.quote(scope)).rejects.toMatchObject({ code: 'payment-relay.offer.missing' });
  });
});
