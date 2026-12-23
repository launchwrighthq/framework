import { type FetchFn, StripePaymentDriver } from '@launchwrighthq/payments';
import { recordedFetch } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { StripeStorefrontPayment } from '../../src/drivers/storefront-payment/storefront-stripe.mts';
import { relayCheckouts, relayOperations } from '../../src/schema.mts';
import { link, prepare, reserve } from '../../src/services/checkout.mts';
import { kit } from './kit.mts';

export async function stripeRecovery() {
  const world = await kit();
  const { rt, product, clock } = world;
  const row = await reserve(rt, await prepare(rt, {
    consumer: 'shop', product: product.key, plan: product.plans[0]!, method: 'card', buyer: 'buyer',
    attempt: 'order', returnUrl: 'https://shop.example.test/',
  }));
  const providerRef = 'cs_test';
  const hosted = 'https://checkout.stripe.com/c/pay/cs_test';
  await rt.db.transaction(async tx => {
    await rt.payments.completeCheckout(row.tenantId, row.paymentId!, { kind: 'redirect', providerRef, url: hosted }, { tx });
    await tx.update(relayCheckouts).set({ state: 'review', pollAt: null, providerRef, hosted }).where(eq(relayCheckouts.id, row.id));
    await tx.delete(relayOperations).where(eq(relayOperations.source, row.id));
  });
  rt.cfg.connections.merchant!.mode = 'recovery';
  rt.cfg.policy.active = [];
  const calls: string[] = [];
  const fetch: FetchFn = async (url, init) => {
    calls.push(init?.method ?? 'GET');
    const recorded = recordedFetch(new URL('../../../fixtures/stripe/completed.json', import.meta.url));
    const res = await recorded(url, init);
    // The local reservation supplies IDs and a signed return URL for each run.
    const body = (await res.text()).replaceAll('"order"', JSON.stringify(row.orderId))
      .replaceAll('"checkout"', JSON.stringify(row.id)).replaceAll('"plan_v1"', JSON.stringify(row.planRef))
      .replaceAll('"https://store.test/return"', JSON.stringify(link(rt, row, 'return')));
    return new Response(body, { status: res.status, headers: res.headers });
  };
  const driver = new StripePaymentDriver({ secretKey: 'fixture', webhookSecret: 'whsec_fixture' }, { fetch, clock });
  const stripe = new StripeStorefrontPayment(driver, { account: 'fake', environment: 'sandbox', installation: 'shop' });
  rt.adapter = () => stripe;
  const request = { action: 'recover' as const, store: 'shop', id: row.id, candidate: providerRef };
  return { ...world, stripe, row, request, requestKey: 'original-key', calls };
}
