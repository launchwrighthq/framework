import { LaunchwrightError } from '@launchwrighthq/kernel';
import { money, StripePaymentDriver, WhopPaymentDriver } from '@launchwrighthq/payments';
import { fakeClock, recordedFetch } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import type { CatalogueWrite } from '../../../src/drivers/storefront-payment/contract.mts';
import { StripeStorefrontPayment } from '../../../src/drivers/storefront-payment/storefront-stripe.mts';
import { WhopStorefrontPayment } from '../../../src/drivers/storefront-payment/storefront-whop.mts';
import { CatalogueProductDriver } from '../../../src/drivers/storefront-product/catalogue.mts';
import { storefrontResponse } from '../../../src/services/storefront.mts';

const providers = ['stripe', 'whop'] as const;
const amount = money('USD', 1200);

function recording(provider: typeof providers[number], file: 'recurring' | 'recovery') {
  const fetch = recordedFetch(new URL('../../../../fixtures/' + provider + '/' + file + '.json', import.meta.url));
  const scope = { account: 'biz_fixture', environment: 'sandbox' as const, installation: file === 'recurring' ? 'fake' : 'demo' };
  const options = { clock: fakeClock('2026-12-22T00:00:00Z'), fetch };
  const adapter = provider === 'stripe'
    ? new StripeStorefrontPayment(new StripePaymentDriver({ secretKey: 'fixture', webhookSecret: 'whsec_fixture' }, options), scope)
    : new WhopStorefrontPayment(new WhopPaymentDriver({
      apiKey: 'fixture', webhookSecret: 'ws_fixture', accountId: scope.account, environment: scope.environment,
    }, options), scope);
  return { adapter, fetch };
}

it.each(providers)('sells the recurring Product X sample with %s and confirms the first charge', async (provider) => {
  const { adapter, fetch } = recording(provider, 'recurring');
  const id = '11111111-2222-4333-a444-555555555555';
  const receipt = 'https://store.test/return';
  const billing = { kind: 'recurring' as const, unit: 'day' as const, count: 30 };
  const terms = { key: 'standard', title: 'Standard', currency: 'USD', minor: '1200', billing };
  const catalogue = new CatalogueProductDriver({ catalogue: [{
    key: 'product-x', title: 'Product X', description: 'A sample product for your storefront.',
    artwork: 'sample-x.svg', returnPath: '/', plans: [terms],
  }] });
  const { product, plan } = await catalogue.quote({
    consumer: 'sample', buyer: 'buyer', tenantId: 'owner', attempt: id, returnUrl: receipt,
    product: 'product-x', plan: 'standard', consent: { phase: 'review', terms },
  });
  const view = { origin: 'https://store.test', displayName: 'Sample', product, plan };
  expect(await storefrontResponse({ ...view, state: 'listing' }).text()).toContain('Product X');
  const review = await storefrontResponse({ ...view, state: 'review' }).text();
  expect(review).toContain('USD 12.00');
  expect(review).toContain('Your plan renews every 30 days');
  const binding = await adapter.ensureBinding({
    title: product.title, productKey: product.key, revision: plan.key, amount, billing: plan.billing,
  }, id);
  const result = await adapter.checkout({
    orderId: id, idempotencyKey: id, customer: {}, title: product.title, planRef: binding.planRef, amount,
    returnUrls: { success: receipt, cancel: receipt }, metadata: { relay_installation_id: 'fake', relay_checkout_id: id },
  }, plan.billing);
  const paid = await adapter.fetchStatus(result.providerRef);
  expect(paid).toMatchObject({
    status: 'succeeded', checkoutId: id, installation: 'fake', orderId: id, amount,
    chargeRef: provider === 'whop' ? 'pay_x' : 'pi_x', subscription: { ref: provider === 'whop' ? 'mem_x' : 'sub_x' },
  });
  expect(await storefrontResponse({ ...view, state: 'paid' }).text()).toContain('Payment confirmed');
  expect(fetch.remaining()).toBe(0);
});

it.each(providers)('resumes %s registration after a lost product response and a title change', async (provider) => {
  const { adapter, fetch } = recording(provider, 'recovery');
  const offer = { title: 'Sample', productKey: 'sample', revision: 'v1', billing: { kind: 'one_time' as const }, amount };
  const writes: string[] = [];
  const execute: CatalogueWrite = async (step, send, recover) => {
    if (step === 'product' && writes.includes(step)) {
      return (await recover())!;
    }
    writes.push(step);
    const id = await send('key-' + step);
    if (step === 'product') throw new LaunchwrightError('fixture.timeout', 'Lost response.');
    return id;
  };
  await expect(adapter.ensureBinding(offer, execute)).rejects.toThrow('Lost response.');
  expect(await adapter.ensureBinding({ ...offer, title: 'Updated' }, execute))
    .toEqual({ productRef: 'prod_fixture', planRef: 'plan_v1' });
  expect(writes).toEqual(['product', 'rename_product', 'plan']);
  expect(fetch.remaining()).toBe(0);
});
