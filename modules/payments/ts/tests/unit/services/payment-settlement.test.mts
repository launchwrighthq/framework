// A fill that comes after a payment failed: the settlement of a failed deposit-address payment,
// and the events that stay refused.
import type { Db } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FakeWebhookBody, money } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { deliver, makeService, outbox, type ServiceWorld, TENANT, USER } from '../../support/service.mts';

const DEPOSIT_DRIVER = { checkout: 'deposit', polling: true, proofs: true };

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
    expect((await outbox(db)).map((e) => e.name)).toEqual(['payments.checkout_started']);
  });

  it('writes the same underpaid note once, so a repeated short fill keeps updated_at', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const { payment, ref } = await buyThenFail(world);
    world.fake.setProof(ref, { received: money('USD', 998), proof: '8453:0xshort' });
    expect(await deliver(world, event(ref, 'succeeded', 'evt_short_a'))).toBe('underpaid');
    const first = await world.service.getPayment(TENANT, payment.id);
    expect(await deliver(world, event(ref, 'succeeded', 'evt_short_b'))).toBe('underpaid');
    expect(await world.service.getPayment(TENANT, payment.id)).toMatchObject({ lastError: first?.lastError, updatedAt: first?.updatedAt });
  });

  it('keeps a failed deposit payment failed when the driver gives no settlement proof', async () => {
    const world = makeService(db, { checkout: 'deposit', polling: true });
    const { payment, ref } = await buyThenFail(world);
    expect(await deliver(world, event(ref, 'succeeded'))).toBe('ignored');
    expect((await world.service.getPayment(TENANT, payment.id))?.state).toBe('failed');
    expect(refusals(world)).toMatchObject([{ driver: 'fake', paymentId: payment.id }]);
  });
});
