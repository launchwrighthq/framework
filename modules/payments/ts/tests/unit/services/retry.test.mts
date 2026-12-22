// A second payment attempt on an open order: quote reuse, the quote cap, the embedded checkout and
// the seller of a payment.
import { asTenant, type Db } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orders, payments } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { deliver, failure, makeService, type ServiceWorld, TENANT, USER } from '../../support/service.mts';

const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000bb';
const QUOTES = { reuseMs: 25 * 60_000, perOrderPerHour: 3 };

let db: Db;
let world: ServiceWorld;

beforeEach(async () => {
  db = await createPaymentsTestDb();
  world = makeService(db, { checkout: 'deposit', embed: true }, { quotes: QUOTES });
});

afterEach(async () => {
  await db.close();
});

function buy(method = 'usdc-base') {
  return world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Audit', method });
}

describe('PaymentService.retry', () => {
  it('gives back the open payment of the same method inside the reuse window', async () => {
    const { order, payment } = await buy();
    const again = await world.service.retry(order.id, 'usdc-base');
    expect(again).toMatchObject({ reused: true, payment: { id: payment.id } });
    expect(world.fake.checkouts.size).toBe(1);
  });

  it('opens no payment on an order of another tenant', async () => {
    const { order } = await buy();
    const error = await failure(asTenant(OTHER_TENANT, () => world.service.retry(order.id, 'usdt-arbitrum')));
    expect(error).toMatchObject({ code: 'payments.not-found', message: `Order ${order.id} does not exist.` });
    expect(await db.select().from(payments)).toHaveLength(1);
    expect((await asTenant(TENANT, () => world.service.retry(order.id, 'usdt-arbitrum'))).reused).toBe(false);
  });

  it('adds a payment with its own checkout for another method', async () => {
    const { order, payment } = await buy();
    const other = await world.service.retry(order.id, 'usdt-arbitrum');
    expect(other.reused).toBe(false);
    expect(other.payment).toMatchObject({ orderId: order.id, method: 'usdt-arbitrum', state: 'pending', amount: 999n });
    expect(other.payment.id).not.toBe(payment.id);
    expect(other.checkout.kind).toBe('deposit');
  });

  it('quotes again for the same method after the reuse window', async () => {
    const { order, payment } = await buy();
    await world.clock.advance(QUOTES.reuseMs + 1);
    const again = await world.service.retry(order.id, 'usdc-base');
    expect(again.reused).toBe(false);
    expect(again.payment.id).not.toBe(payment.id);
  });

  it('refuses a quote past the cap per order per hour with payments.quote.limit', async () => {
    const { order } = await buy('m0');
    await world.service.retry(order.id, 'm1');
    await world.service.retry(order.id, 'm2');
    const error = await failure(world.service.retry(order.id, 'm3'));
    expect(error.code).toBe('payments.quote.limit');
    expect(await db.select().from(payments).where(eq(payments.orderId, order.id))).toHaveLength(QUOTES.perOrderPerHour);
  });

  it('refuses a paid order with payments.order.not_payable', async () => {
    const { order, payment } = await buy();
    await deliver(world, { id: 'evt_1', type: 'payment.updated', providerRef: payment.providerRef as string, status: 'succeeded', amount: { currency: 'USD', minor: '999' } });
    const error = await failure(world.service.retry(order.id, 'usdt-arbitrum'));
    expect(error.code).toBe('payments.order.not_payable');
  });

  it('lets an earlier payment settle the order after a retry', async () => {
    const { order, payment } = await buy();
    await world.service.retry(order.id, 'usdt-arbitrum');
    await deliver(world, { id: 'evt_1', type: 'payment.updated', providerRef: payment.providerRef as string, status: 'succeeded', amount: { currency: 'USD', minor: '999' } });
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0]).toMatchObject({ state: 'paid', paidPaymentId: payment.id });
  });
});

describe('PaymentService.checkout', () => {
  it('gives an embed checkout and stores its parameters for ui embed', async () => {
    const started = await world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Audit', ui: 'embed' });
    expect(started.checkout).toMatchObject({ kind: 'embed', params: { sessionId: started.payment.providerRef } });
    expect(started.payment.checkout).toEqual({ kind: 'embed', params: { sessionId: started.payment.providerRef } });
  });

  it('refuses ui embed on a driver without embeddedCheckout', async () => {
    world = makeService(db);
    const error = await failure(world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Audit', ui: 'embed' }));
    expect(error.code).toBe('payments.capability');
  });

  it('stores the seller and passes it to the driver and to a refund', async () => {
    world = makeService(db);
    const started = await world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Audit', seller: '7001' });
    expect(started.payment.seller).toBe('7001');
    expect(world.fake.checkouts.get(started.payment.providerRef as string)?.input.seller).toBe('7001');
    await deliver(world, { id: 'evt_1', type: 'payment.updated', providerRef: started.payment.providerRef as string, chargeRef: 'ch_1', status: 'succeeded', amount: { currency: 'USD', minor: '999' } });
    await world.service.refund({ userId: 'admin', tenantId: USER.tenantId, via: 'system' }, started.payment.id);
    expect(world.fake.refunds[0]?.seller).toBe('7001');
  });
});
