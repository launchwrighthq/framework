import { auditProvider } from '@launchwrighthq/audit';
import { dbProvider } from '@launchwrighthq/db';
import type { HandlerArgs } from '@launchwrighthq/http';
import { createApp, createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { EntitlementService, type FetchFn, money, PAYMENT_DRIVERS, PaymentManager, PaymentService, paymentsProvider, receiveWebhook } from '@launchwrighthq/payments';
import { queueProvider } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { afterEach, expect, it, vi } from 'vitest';
import { server, type ServerAction } from '../../../src/http/server.mts';
import { launch } from '../../../src/services/checkout.mts';
import type { Runtime } from '../../../src/services/common.mts';
import { registerOffer, RemotePaymentDriver, remotePaymentProvider } from '../../../src/services/remote-payment.mts';
import { ingest } from '../../../src/services/worker.mts';
import { PAYMENT_RELAY } from '../../../src/tokens.mts';
import { kit } from '../../support/kit.mts';

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const release of cleanup.splice(0)) await release();
});

it('boots the consumer driver without a store or merchant keys', async () => {
  const shop = {
    driver: 'payment-relay', origin: 'https://relay.example.test', consumer: 'app', storeOrigins: ['https://shop.example.test'],
    webhookSecret: 'd'.repeat(32), runtimeKey: 'b'.repeat(32), environment: 'sandbox',
  };
  const app = createApp({
    providers: [dbProvider, rbacProvider, auditProvider, queueProvider, paymentsProvider, remotePaymentProvider],
    config: { db: { driver: 'pglite' }, payments: { default: 'shop', drivers: { shop } } },
    logger: jsonLogger({ write: () => undefined }),
  });
  cleanup.push(() => app.shutdown());
  await app.boot();
  expect(app.get(PAYMENT_DRIVERS).driver('shop')).toBeInstanceOf(RemotePaymentDriver);
  expect(app.has(PAYMENT_RELAY)).toBe(false);
});

function transport(rt: Runtime): FetchFn {
  return async (url, init) => {
    const req = new Request(url, init);
    const path = new URL(url).pathname;
    const action = req.method === 'POST' ? path.split('/').at(-1) as ServerAction : 'read';
    const body = req.method === 'POST' ? await req.json() : undefined;
    const ctx = { req, params: { id: path.split('/').at(-1) } };
    return Response.json(await server(rt, action, { ctx, body } as unknown as HandlerArgs));
  };
}

function consumer(rt: Runtime) {
  const { db, clock } = rt;
  const cfg = rt.cfg.consumers.app!;
  const account = { origin: 'https://relay.example.test', consumer: 'app' };
  const fetch = transport(rt);
  const remote = new RemotePaymentDriver({
    ...account, storeOrigins: ['https://shop.example.test'], environment: rt.cfg.environment,
    runtimeKey: cfg.token, webhookSecret: cfg.callbackSecret,
  }, { clock, fetch });
  const drivers = new PaymentManager({ default: 'shop', drivers: { shop: { driver: 'payment-relay' } } }, createContainer());
  drivers.extend('payment-relay', () => remote);
  const entitlements = new EntitlementService({ db, clock });
  const payments = new PaymentService({ db, clock, drivers, entitlements },
    { reconcile: { maxAgeMs: 3600000, batch: 10 }, orderTtlMs: 3600000 });
  return { payments, entitlements, remote, fetch, registration: { ...account, planToken: cfg.planToken } };
}

it('settles the remote order once and acknowledges the same signed delivery on replay', async () => {
  const { rt, actor, relay, fake, product, close } = await kit();
  cleanup.push(close);
  const { payments, entitlements, remote, fetch, registration } = consumer(rt);
  const preview = await registerOffer(registration, product, undefined, { fetch });
  expect((await registerOffer(registration, product, preview.preview, { fetch })).applied).toBe(true);
  const subject = { tenantId: actor.tenantId, type: 'user' as const, id: actor.userId };
  const back = 'https://app.example.test/';
  const { checkout, payment } = await payments.checkout({
    subject, offer: { product: product.key, plan: 'once' }, title: 'Standard', price: money('USD', 1200),
    features: [{ feature: 'sample' }], returnUrls: { success: back, cancel: back },
  });
  const checkoutId = checkout.providerRef;
  expect((await remote.status(checkoutId)).paymentId).toBe(payment.id);
  await launch(rt, { id: checkoutId, tenantId: actor.tenantId });
  const providerRef = [...fake.checkouts.keys()][0]!;
  const signed = fake.sign({ id: 'notice', type: 'payment.updated', providerRef, chargeRef: 'native',
    amount: { minor: '1200', currency: 'USD' }, status: 'succeeded' });
  expect(await ingest(rt, 'shop', 'merchant', signed.raw, new Headers(signed.headers))).toBe('stored');
  const replies: unknown[] = [];
  rt.fetch = async (url, init) => {
    const respond = () => receiveWebhook({ ctx: {
      req: new Request(url, init), params: { driver: 'shop' }, get: () => payments,
    } } as unknown as HandlerArgs);
    const ack = await respond();
    replies.push(ack, await respond());
    return Response.json(ack);
  };
  expect(await entitlements.has(subject, 'sample')).toBe(false);
  await relay.process();
  expect(replies).toEqual([
    { ok: true, outcome: 'applied', eventId: expect.any(String) },
    { ok: true, outcome: 'duplicate', eventId: expect.any(String) },
  ]);
  expect(await entitlements.has(subject, 'sample')).toBe(true);
  expect(await remote.status(checkoutId)).toMatchObject({ state: 'paid', delivery: 'done' });
  expect((await payments.getPayment(actor.tenantId, payment.id))?.chargeRef).not.toBe('native');
  const send = remote.refund.bind(remote);
  vi.spyOn(remote, 'refund').mockImplementation(async (input) => {
    const answer = await send(input);
    await relay.process();
    return answer;
  });
  const refund = (key: string) => payments.refund(actor, payment.id, 100, 'Partial return', key);
  expect(await refund('first')).toMatchObject({ status: 'succeeded', payment: { refunded: 100n } });
  expect(await refund('first')).toMatchObject({ status: 'succeeded', payment: { refunded: 100n } });
  expect(await refund('second')).toMatchObject({ status: 'succeeded', payment: { refunded: 200n } });
  expect(fake.refunds).toHaveLength(2);
});

it('keeps the original consumer payment ID from the prepared action through refund', async () => {
  const { rt, actor, relay, fake, product, close } = await kit();
  cleanup.push(close);
  const { remote } = consumer(rt);
  const paymentId = 'external-payment';
  const request = {
    product: product.key, plan: product.plans[0]!, method: 'card', paymentId, attempt: 'attempt',
    buyer: actor.userId, returnUrl: 'https://app.example.test/',
  };
  await expect(remote.prepare({ ...request, paymentId: '' })).rejects.toThrow();
  const { checkoutId } = await remote.prepare(request);
  expect(await remote.status(checkoutId)).toMatchObject({ paymentId, state: 'prepared' });
  await launch(rt, { id: checkoutId, tenantId: actor.tenantId });
  const providerRef = [...fake.checkouts.keys()][0]!;
  const signed = fake.sign({ id: 'notice', type: 'payment.updated', providerRef, chargeRef: 'native',
    amount: { minor: '1200', currency: 'USD' }, status: 'succeeded' });
  expect(await ingest(rt, 'shop', 'merchant', signed.raw, new Headers(signed.headers))).toBe('stored');
  const deliveries: unknown[] = [];
  rt.fetch = async (url, init) => {
    const req = new Request(url, init);
    const event = await remote.verifyWebhook(new Uint8Array(await req.arrayBuffer()), Object.fromEntries(req.headers));
    deliveries.push(event);
    return Response.json({ ok: true, eventId: event.eventId, outcome: 'applied' });
  };
  await relay.process();
  const sale = await remote.status(checkoutId);
  expect(sale).toMatchObject({ paymentId, state: 'paid', delivery: 'done' });
  const amount = money('USD', 1200);
  await remote.refund({ paymentId, providerRef: checkoutId, chargeRef: sale.chargeId!, amount, idempotencyKey: 'refund-request' });
  await relay.process();
  const reference = { providerRef: checkoutId, paymentId, chargeRef: sale.chargeId };
  expect(deliveries).toMatchObject([
    { ...reference, status: 'succeeded', amount },
    { ...reference, status: 'refunded', refund: { amount } },
  ]);
});
