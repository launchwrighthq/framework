// A store sale through the service: the store checkout, the purchase that the app posts, and an App
// Store renewal that writes its own payment row.
import type { Db } from '@launchwrighthq/db';
import { createContainer } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EntitlementService, orders, PaymentManager, payments, PaymentService } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { outbox } from '../../support/service.mts';
import { appleNotification, appStoreDriver, clientTransaction, googlePlayDriver, storeClock } from '../../support/store-kits.mts';

const USER = { tenantId: '0190f0f0-0000-7000-8000-0000000000aa', type: 'user' as const, id: 'u1' };

let db: Db;
let service: PaymentService;
let entitlements: EntitlementService;

beforeEach(async () => {
  db = await createPaymentsTestDb();
  const manager = new PaymentManager({ default: 'app-store', drivers: { 'app-store': {}, 'google-play': {} } }, createContainer());
  manager.extend('app-store', () => appStoreDriver());
  manager.extend('google-play', () => googlePlayDriver());
  entitlements = new EntitlementService({ db, clock: storeClock });
  service = new PaymentService({ db, drivers: manager, entitlements, clock: storeClock });
});

afterEach(async () => {
  await db.close();
});

/** A payment whose id is the account token of the recorded purchase. */
async function storePayment(id: string, productId: string, periodDays?: number, driver = 'app-store') {
  const req = { driver, subject: USER, price: { currency: 'USD', minor: periodDays ? 1499 : 999 }, title: 'Store', planRef: productId, features: [{ feature: 'pro' }] };
  const started = periodDays ? await service.subscribe({ ...req, periodDays }) : await service.checkout(req);
  await db.update(payments).set({ id, providerRef: id }).where(eq(payments.id, started.payment.id));
  return { ...started, paymentId: id };
}

describe('PaymentService store sales', () => {
  it('gives a store checkout with the product id and the payment id as account token', async () => {
    const started = await service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Credits', planRef: 'credits.pack_100' });
    expect(started.checkout).toEqual({ kind: 'store', providerRef: started.payment.id, productId: 'credits.pack_100', accountToken: started.payment.id });
  });

  it('settles the payment of a purchase that the app posts', async () => {
    const { paymentId } = await storePayment('0190f0f0-0000-7000-8000-00000000b001', 'credits.pack_100');
    const outcome = await service.confirmPurchase('app-store', { providerRef: paymentId, productId: 'credits.pack_100', token: clientTransaction('app-store/transaction.one-time.json') });
    expect(outcome).toBe('settled');
    expect((await db.select().from(payments).where(eq(payments.id, paymentId)))[0]).toMatchObject({ state: 'succeeded', chargeRef: '2000000000000001' });
  });

  it('writes a renewal payment row for DID_RENEW of a paid subscription', async () => {
    const { paymentId, order } = await storePayment('0190f0f0-0000-7000-8000-00000000b002', 'premium.monthly', 30);
    const first = appleNotification('app-store/notification.one-time-charge.json', 'app-store/transaction.subscription.json');
    expect(await service.handleWebhook('app-store', first.raw, first.headers)).toBe('settled');
    const renew = appleNotification('app-store/notification.did-renew.json', 'app-store/transaction.renewal.json');
    expect(await service.handleWebhook('app-store', renew.raw, renew.headers)).toBe('settled');
    const rows = await db.select().from(payments).where(eq(payments.orderId, order.id));
    expect(rows.map((r) => [r.chargeRef, r.state]).sort()).toEqual([
      ['2000000000000010', 'succeeded'],
      ['2000000000000011', 'succeeded'],
    ]);
    expect(rows.find((r) => r.id === paymentId)?.chargeRef).toBe('2000000000000010');
  });

  it('settles a purchase whose storefront price is in another currency at the order price', async () => {
    const { paymentId, order } = await storePayment('0190f0f0-0000-7000-8000-00000000b003', 'credits.pack_100');
    const outcome = await service.confirmPurchase('app-store', { providerRef: paymentId, productId: 'credits.pack_100', token: clientTransaction('app-store/transaction.storefront.json') });
    expect(outcome).toBe('settled');
    expect((await db.select().from(payments).where(eq(payments.id, paymentId)))[0]).toMatchObject({ state: 'succeeded', received: order.amount, currency: order.currency });
    expect(await entitlements.has(USER, 'pro')).toBe(true);
  });

  it('refuses a purchase of another product than the store checkout', async () => {
    const { paymentId } = await storePayment('0190f0f0-0000-7000-8000-00000000b001', 'credits.pack_500');
    const outcome = await service.confirmPurchase('app-store', { providerRef: paymentId, productId: 'credits.pack_100', token: clientTransaction('app-store/transaction.one-time.json') });
    expect(outcome).toBe('mismatch');
    expect((await db.select().from(payments).where(eq(payments.id, paymentId)))[0]).toMatchObject({ state: 'pending', lastError: 'product credits.pack_100, expected credits.pack_500' });
    expect(await entitlements.has(USER, 'pro')).toBe(false);
  });

  it.each(['app-store', 'google-play'])('grants the free trial of %s with a zero amount and a trial flag', async (driver) => {
    const { paymentId, order } = await storePayment('0190f0f0-0000-7000-8000-00000000b004', 'premium.monthly', 30, driver);
    const token = driver === 'app-store' ? clientTransaction('app-store/transaction.trial.json') : 'tok-sub-trial';
    expect(await service.confirmPurchase(driver, { providerRef: paymentId, productId: 'premium.monthly', token })).toBe('settled');
    expect((await db.select().from(payments).where(eq(payments.id, paymentId)))[0]).toMatchObject({ state: 'succeeded', received: 0n });
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0]).toMatchObject({ state: 'paid', subscriptionState: 'trialing' });
    expect(await entitlements.has(USER, 'pro')).toBe(true);
    const settled = (await outbox(db)).find((e) => e.name === 'payments.settled');
    expect(settled?.payload).toMatchObject({ paymentId, trial: true, amount: { currency: order.currency, minor: '0' } });
  });
});
