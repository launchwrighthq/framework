// A fill that comes after a payment failed: the settlement of a failed deposit-address payment,
// the events that stay refused, and the reconcile pass over failed and expired payments.
import type { Db } from '@launchwrighthq/db';
import { createContainer } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EntitlementService, FakeChainReader, type FakeWebhookBody, money, PaymentManager, PaymentService, RelayPaymentDriver, transition } from '../../../src/index.mts';
import { CHAIN_ID, createPaymentsTestDb, seedChain } from '../../../src/testing/index.mts';
import { clock, type Exchange, fixture, recordedFetch } from '../../support/http.mts';
import { DEPOSIT, FILL, RELAY, RELAY_QUOTE_URL } from '../../support/kits.mts';
import { deliver, makeService, outbox, type ServiceWorld, TENANT, USER } from '../../support/service.mts';

const DEPOSIT_DRIVER = { checkout: 'deposit', polling: true, proofs: true };
const HOUR_MS = 3_600_000;

let db: Db;

beforeEach(async () => {
  db = await createPaymentsTestDb();
});

afterEach(async () => {
  await db.close();
});

function buy(world: ServiceWorld) {
  return world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Pro pack', features: [{ feature: 'pro' }] });
}

function event(ref: string, status: 'failed' | 'succeeded', id = `evt_${status}_${ref}`): FakeWebhookBody {
  return { id, type: 'payment.updated', providerRef: ref, status, amount: { currency: 'USD', minor: '999' } };
}

/** A payment that a provider refund moved to `failed`. */
async function buyThenFail(world: ServiceWorld) {
  const started = await buy(world);
  const ref = started.payment.providerRef as string;
  expect(await deliver(world, event(ref, 'failed'))).toBe('updated');
  return { ...started, ref };
}

function refusals(world: ServiceWorld): Array<Record<string, unknown>> {
  return world.lines.filter((line) => line.msg === 'payments.event.refused');
}

describe('PaymentSettlement.settle', () => {
  it('settles a failed deposit payment when a later fill covers the price, and pays its order', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const { order, payment, ref } = await buyThenFail(world);
    expect(await deliver(world, event(ref, 'succeeded'))).toBe('settled');
    expect(await world.service.getPayment(TENANT, payment.id)).toMatchObject({ state: 'succeeded', received: 999n, proof: `fake:${ref}` });
    expect(await world.service.getOrder(TENANT, order.id)).toMatchObject({ state: 'paid', paidPaymentId: payment.id });
    expect(refusals(world)).toEqual([]);
  });

  it('settles a failed payment once when two deliveries report the same fill', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const { ref } = await buyThenFail(world);
    expect(await deliver(world, event(ref, 'succeeded', 'evt_fill_a'))).toBe('settled');
    expect(await deliver(world, event(ref, 'succeeded', 'evt_fill_b'))).toBe('already');
    expect((await outbox(db)).filter((row) => row.name === 'payments.settled')).toHaveLength(1);
  });

  it('keeps a failed payment failed when its driver has no deposit address', async () => {
    const world = makeService(db);
    const { order, payment, ref } = await buyThenFail(world);
    expect(await deliver(world, event(ref, 'succeeded'))).toBe('ignored');
    expect((await world.service.getPayment(TENANT, payment.id))?.state).toBe('failed');
    expect((await world.service.getOrder(TENANT, order.id))?.state).toBe('pending');
    expect(refusals(world)).toMatchObject([{ level: 'warn', driver: 'fake', paymentId: payment.id }]);
  });

  it('keeps a failed payment failed when the proof does not cover the price', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const { order, payment, ref } = await buyThenFail(world);
    world.fake.setProof(ref, { received: money('USD', 998), proof: '8453:0xshort' });
    expect(await deliver(world, event(ref, 'succeeded'))).toBe('underpaid');
    expect((await world.service.getPayment(TENANT, payment.id))?.state).toBe('failed');
    expect((await world.service.getOrder(TENANT, order.id))?.state).toBe('pending');
    expect(refusals(world)).toMatchObject([{ driver: 'fake', paymentId: payment.id }]);
    expect(await outbox(db)).toEqual([]);
  });

  it('keeps a failed deposit payment failed when the driver gives no settlement proof', async () => {
    const world = makeService(db, { checkout: 'deposit', polling: true });
    const { payment, ref } = await buyThenFail(world);
    expect(await deliver(world, event(ref, 'succeeded'))).toBe('ignored');
    expect((await world.service.getPayment(TENANT, payment.id))?.state).toBe('failed');
    expect(refusals(world)).toMatchObject([{ driver: 'fake', paymentId: payment.id }]);
  });
});

describe('PaymentService.reconcile', () => {
  it('settles a failed and an expired deposit payment whose fill came with no webhook', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const failed = await buyThenFail(world);
    const expired = await buy(world);
    await transition(db, 'payment', expired.payment, 'pending', 'expired');
    world.fake.setStatus(failed.ref, 'succeeded');
    world.fake.setStatus(expired.payment.providerRef as string, 'succeeded');
    expect(await world.service.reconcile()).toMatchObject({ checked: 2, changed: 2, errors: 0 });
    expect((await world.service.getOrder(TENANT, failed.order.id))?.state).toBe('paid');
    expect((await world.service.getOrder(TENANT, expired.order.id))?.state).toBe('paid');
  });

  it('reads the open payments before the failed ones when the batch is full', async () => {
    const world = makeService(db, DEPOSIT_DRIVER, { reconcile: { maxAgeMs: HOUR_MS, batch: 1 } });
    const failed = await buyThenFail(world);
    await world.clock.advance(1000);
    const open = await buy(world);
    world.fake.setStatus(failed.ref, 'succeeded');
    world.fake.setStatus(open.payment.providerRef as string, 'succeeded');
    expect(await world.service.reconcile()).toMatchObject({ checked: 1, changed: 1 });
    expect((await world.service.getPayment(TENANT, open.payment.id))?.state).toBe('succeeded');
    expect((await world.service.getPayment(TENANT, failed.payment.id))?.state).toBe('failed');
  });

  it('leaves a failed payment older than reconcile.maxAgeMs unread', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const failed = await buyThenFail(world);
    world.fake.setStatus(failed.ref, 'succeeded');
    await world.clock.advance(2 * HOUR_MS);
    expect(await world.service.reconcile()).toMatchObject({ checked: 0, changed: 0 });
    expect((await world.service.getPayment(TENANT, failed.payment.id))?.state).toBe('failed');
  });

  it('leaves the failed payments of a polling driver without a deposit address unread', async () => {
    const world = makeService(db, { polling: true });
    const failed = await buyThenFail(world);
    world.fake.setStatus(failed.ref, 'succeeded');
    expect(await world.service.reconcile()).toMatchObject({ checked: 0, changed: 0 });
  });
});

describe('PaymentService.reconcile with the relay driver', () => {
  it('settles a refunded deposit when its fill arrives with no webhook, and keeps the quote id', async () => {
    const requests: Exchange = { method: 'GET', url: /^https:\/\/api\.relay\.link\/requests\/v3\?/, file: 'relay/requests.refund.json' };
    const http = recordedFetch([{ method: 'POST', url: RELAY_QUOTE_URL, file: 'relay/quote.json' }, requests]);
    const relay = new RelayPaymentDriver(RELAY, { fetch: http.fetch, clock, chain: seedChain(new FakeChainReader()) });
    const drivers = new PaymentManager({ default: 'relay', drivers: { relay: RELAY } }, createContainer());
    drivers.extend('relay', () => relay);
    const service = new PaymentService({ db, drivers, entitlements: new EntitlementService({ db, clock }), clock }, { reconcile: { maxAgeMs: HOUR_MS, batch: 100 }, orderTtlMs: HOUR_MS });

    const { order, payment } = await service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Pro pack' });
    expect(payment).toMatchObject({ providerRef: DEPOSIT, checkout: { kind: 'deposit', quoteRequestId: fixture('relay/quote.json').requestId } });

    expect(await service.reconcile()).toMatchObject({ checked: 1, changed: 1, errors: 0 });
    expect((await service.getPayment(TENANT, payment.id))?.state).toBe('failed');

    requests.file = 'relay/requests.refund-then-fill.json';
    expect(await service.reconcile()).toMatchObject({ checked: 1, changed: 1, errors: 0 });
    expect(await service.getPayment(TENANT, payment.id)).toMatchObject({ state: 'succeeded', received: 999n, proof: `${CHAIN_ID}:${FILL}` });
    expect(await service.getOrder(TENANT, order.id)).toMatchObject({ state: 'paid', paidPaymentId: payment.id });
  });
});
