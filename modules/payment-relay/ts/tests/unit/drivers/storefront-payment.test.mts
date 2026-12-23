import { hmacBase64, hmacHex } from '@launchwrighthq/kernel/crypto';
import { money, StripePaymentDriver, WhopPaymentDriver } from '@launchwrighthq/payments';
import { fakeClock, recordedFetch } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { assert, expect, it } from 'vitest';
import { StripeStorefrontPayment } from '../../../src/drivers/storefront-payment/storefront-stripe.mts';
import { WhopStorefrontPayment } from '../../../src/drivers/storefront-payment/storefront-whop.mts';
import { relayCheckouts, relayDeliveries, relayOperations } from '../../../src/schema.mts';
import { checkoutInput, launch } from '../../../src/services/checkout.mts';
import { stripeRecovery } from '../../support/stripe-recovery.mts';

const scope = { account: 'biz_fixture', environment: 'sandbox' as const, installation: 'demo' };
const clock = fakeClock('2026-12-22T00:00:00Z');
const metadata = { order_id: 'order', relay_installation_id: 'demo', relay_checkout_id: 'checkout' };
const amount = money('USD', 1200);
const tagged = { amount, gross: money('USD', 1300), tax: money('USD', 100), checkoutId: 'checkout', installation: 'demo', orderId: 'order' };

function stripe() {
  const fetch = recordedFetch(new URL('../../../../fixtures/stripe/hosted.json', import.meta.url));
  const payment = new StripePaymentDriver({ secretKey: 'fixture', webhookSecret: 'whsec_fixture' }, { fetch, clock });
  return new StripeStorefrontPayment(payment, scope);
}

function whop() {
  const fetch = recordedFetch(new URL('../../../../fixtures/whop/hosted.json', import.meta.url));
  const payment = new WhopPaymentDriver({ apiKey: 'fixture', webhookSecret: 'ws_fixture', accountId: scope.account, environment: scope.environment }, { fetch, clock });
  return new WhopStorefrontPayment(payment, scope);
}

function stripeReceipt(payment_status: string, livemode = false, tax: number | null = 100) {
  const object = { id: 'cs_test', metadata, amount_subtotal: 1200, amount_total: 1300, currency: 'usd', payment_status,
    status: 'complete', ...(tax == null ? {} : { total_details: { amount_tax: tax } }), mode: 'payment', payment_intent: 'pi_test' };
  const raw = Buffer.from(JSON.stringify({ type: 'checkout.session.completed', id: 'evt', livemode, data: { object } }));
  const time = String(clock.now() / 1000);
  const mac = hmacHex('whsec_fixture', [time + '.', raw]);
  return { raw, headers: { 'stripe-signature': 't=' + time + ',v1=' + mac } };
}

it('restores a completed Stripe session without reopening it and settles with its original key', async ({ onTestFinished }) => {
  const { rt, actor, relay, row, stripe, request, requestKey, calls, close } = await stripeRecovery();
  onTestFinished(close);
  const { db } = rt;
  const restore = { ...request, requestKey };
  await expect(stripe.lookupOperation(checkoutInput(rt, row, requestKey), request.candidate)).rejects.toMatchObject({ code: 'payment-relay.evidence' });
  await expect(relay.command(actor, { ...restore, requestKey: 'wrong' })).rejects.toMatchObject({ code: 'payment-relay.evidence' });
  const preview = await relay.command(actor, restore);
  assert('preview' in preview);
  const apply = { ...restore, expected: preview.preview, apply: true, reason: 'Restore checkout' };
  await relay.command(actor, apply);
  await relay.command(actor, apply);
  await expect(relay.command(actor, { ...restore, requestKey: 'wrong' })).rejects.toMatchObject({ code: 'payment-relay.evidence' });
  expect(await db.select().from(relayOperations).where(eq(relayOperations.source, row.id)))
    .toMatchObject([{ state: 'done', result: { requestKey, providerRef: request.candidate } }]);
  expect(await db.select().from(relayDeliveries)).toHaveLength(0);
  const review = await relay.command(actor, request);
  assert('preview' in review);
  await relay.command(actor, { ...request, expected: review.preview, apply: true, reason: 'Reconcile' });
  expect(await db.select().from(relayCheckouts)).toMatchObject([{ state: 'paid', providerRef: request.candidate }]);
  expect(await rt.payments.getPayment(row.tenantId, row.paymentId!)).toMatchObject({ state: 'succeeded', chargeRef: 'pi_test' });
  expect(await db.select().from(relayDeliveries)).toHaveLength(1);
  await expect(launch(rt, row)).rejects.toMatchObject({ code: 'payment-relay.closed' });
  expect([...new Set(calls)]).toEqual(['GET']);
});

it('keeps an unpaid session confirming and separates tax after payment', async () => {
  const pending = stripeReceipt('unpaid');
  expect(await stripe().resolveReceipt(pending.raw, pending.headers)).toMatchObject({ status: 'confirming' });
  const paid = stripeReceipt('paid');
  expect(await stripe().resolveReceipt(paid.raw, paid.headers)).toMatchObject({ ...tagged, chargeRef: 'pi_test' });
  const live = stripeReceipt('paid', true);
  await expect(stripe().verifyReceipt(live.raw, live.headers)).rejects.toMatchObject({ code: 'payment-relay.evidence' });
});

it.each([null, 0, 50, 150])('holds a Stripe gross excess without matching tax evidence when tax is %s', async tax => {
  const { raw, headers } = stripeReceipt('paid', false, tax);
  const adapter = stripe();
  expect((await adapter.verifyReceipt(raw, headers))?.eventId).toBe('evt');
  await expect(adapter.resolveReceipt(raw, headers)).rejects.toMatchObject({ code: 'payment-relay.evidence' });
});

function whopReceipt(tax?: number) {
  const data = { id: 'pay_test', metadata, account_id: scope.account, status: 'paid', variant_id: 'plan_v1',
    checkout_configuration_id: 'config', subtotal: 12, total: 13, net_amount: 11, currency: 'usd',
    ...(tax == null ? {} : { tax: { amount: { amount: String(tax), decimals: 2, currency: 'usd' }, behavior: 'exclusive' } }) };
  const raw = Buffer.from(JSON.stringify({ type: 'payment.succeeded', id: 'evt', data }));
  const time = String(clock.now() / 1000);
  const mac = hmacBase64('ws_fixture', ['evt.' + time + '.', raw]);
  const headers = { 'webhook-id': 'evt', 'webhook-timestamp': time, 'webhook-signature': 'v1,' + mac };
  return { raw, headers };
}

it('checks Whop totals and preserves the exact native plan', async () => {
  const { raw, headers } = whopReceipt(1);
  expect(await whop().resolveReceipt(raw, headers)).toMatchObject({ ...tagged, providerRef: 'config', planRef: 'plan_v1', net: money('USD', 1100) });
});

it.each([undefined, 0, 0.5, 1.5])('holds a gross excess without matching tax evidence for review when tax is %s', async tax => {
  const { raw, headers } = whopReceipt(tax);
  const adapter = whop();
  expect((await adapter.verifyReceipt(raw, headers))?.eventId).toBe('evt');
  await expect(adapter.resolveReceipt(raw, headers)).rejects.toMatchObject({ code: 'payment-relay.evidence' });
});

it('keeps calendar periods distinct from day intervals', async () => {
  const offer = { title: 'Sample', productKey: 'sample', revision: 'v2', amount, billing: { kind: 'recurring' as const, unit: 'month' as const, count: 1 } };
  expect(await stripe().inspectOffer(offer)).toBe('create');
  expect(await whop().inspectOffer(offer)).toBe('blocked');
  expect(await whop().inspectOffer({ ...offer, billing: { kind: 'recurring', unit: 'day', count: 30 } })).toBe('create');
});
