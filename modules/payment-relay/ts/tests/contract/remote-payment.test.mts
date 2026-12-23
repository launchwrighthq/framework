import { runContract } from '@launchwrighthq/kernel/testing';
import { money } from '@launchwrighthq/payments';
import { paymentContract } from '@launchwrighthq/payments/testing';
import { fakeClock, recordedFetch } from '@launchwrighthq/testing';
import { lwSignatureHeader } from '@launchwrighthq/webhooks';
import { expect, it } from 'vitest';
import { registerOffer, RemotePaymentDriver } from '../../src/services/remote-payment.mts';

const config = {
  origin: 'https://relay.test', storeOrigins: ['https://store.test'], environment: 'sandbox', consumer: 'demo',
  runtimeKey: 'r'.repeat(32), webhookSecret: 'w'.repeat(32),
};
const checkoutId = '11111111-2222-4333-a444-555555555555';
const price = { currency: 'USD', minor: '1200' };
const checkout = {
  customer: {}, offer: { buyer: 'buyer', title: 'Sample', product: 'sample', plan: 'basic' }, amount: money('USD', 1200),
  title: 'Sample', orderId: 'order', idempotencyKey: 'payment',
  returnUrls: { success: 'https://demo.test/return', cancel: 'https://demo.test/return' },
};
const clock = fakeClock('2026-01-01T00:00:00Z');
const recording = new URL('../../../fixtures/remote/client.json', import.meta.url);

function client() {
  return new RemotePaymentDriver(config, { clock, fetch: recordedFetch(recording) });
}

function signed(changes: Record<string, unknown> = {}, age = 0) {
  const data = {
    version: 1, checkoutId, consumer: 'demo', paymentId: 'payment', eventId: 'event', environment: 'sandbox',
    occurredAt: clock.date().toISOString(), effect: { kind: 'settled', chargeId: 'charge', paid: price }, ...changes,
  };
  const raw = Buffer.from(JSON.stringify({ id: 'event', type: 'payment-relay.effect', data }));
  const signature = lwSignatureHeader(config.webhookSecret, Math.floor(clock.now() / 1000) - age, 'event', raw);
  return { raw, headers: { 'lw-signature': signature, 'lw-delivery': 'event' } };
}

runContract(paymentContract({
  checkout, providerRef: checkoutId, succeeded: signed(), signsBody: true, stale: signed({}, 301),
  subscription: { ...checkout, periodDays: 7 },
  refund: { providerRef: checkoutId, paymentId: 'payment', chargeRef: 'charge', amount: checkout.amount, idempotencyKey: 'refund' },
}), client);

it('previews registration separately from checkout and cancellation', async () => {
  const plan = { key: 'basic', title: 'Sample', ...price, billing: { kind: 'one_time' as const } };
  const report = await registerOffer({ origin: config.origin, consumer: 'demo', planToken: 'p'.repeat(32) },
    { key: 'sample', title: 'Sample', plans: [plan] }, undefined, { fetch: recordedFetch(recording) });
  expect(report.applied).toBe(false);
  const remote = client();
  const intent = await remote.prepare({
    product: 'sample', plan, paymentId: 'payment', attempt: 'payment', buyer: 'buyer', returnUrl: checkout.returnUrls.success, method: 'card',
  });
  expect(intent.action).toContain('https://store.test/checkout/');
  expect((await remote.fetchStatus(checkoutId)).status).toBe('pending');
  await remote.cancelSubscription('member', { atPeriodEnd: true, paymentId: 'payment' });
});

it('refuses a signed callback for another owner or event', async () => {
  for (const change of [{ consumer: 'another' }, { environment: 'production' }, { eventId: 'other' }]) {
    const { raw, headers } = signed(change);
    await expect(client().verifyWebhook(raw, headers)).rejects.toMatchObject({ code: 'payments.webhook.signature' });
  }
});

it('preserves the original payment and paid period on renewal', async () => {
  const paidThrough = '2026-02-01T00:00:00Z';
  const { raw, headers } = signed({ effect: { kind: 'renewed', chargeId: 'cycle', paid: price, subscriptionId: 'member', paidThrough } });
  expect(await client().verifyWebhook(raw, headers)).toMatchObject({
    renewal: true, providerRef: checkoutId, paymentId: 'payment', chargeRef: 'cycle',
    subscription: { ref: 'member', periodEnd: new Date(paidThrough) },
  });
});
