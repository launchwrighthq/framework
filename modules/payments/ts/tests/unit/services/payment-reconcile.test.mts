// The reconcile pass: open payments by age, closed payments of a deposit address by their last
// change and their last check, and the stale pass. Row times are set by hand, because the database
// stamps `created_at` and `updated_at` with the real clock.
import type { Db } from '@launchwrighthq/db';
import { createContainer } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EntitlementService, FakeChainReader, type FakeWebhookBody, PaymentManager, payments, PaymentService, RelayPaymentDriver, transition } from '../../../src/index.mts';
import { CHAIN_ID, createPaymentsTestDb, seedChain } from '../../../src/testing/index.mts';
import { clock, type Exchange, fixture, recordedFetch } from '../../support/http.mts';
import { DEPOSIT, FILL, RELAY, RELAY_QUOTE_URL } from '../../support/kits.mts';
import { deliver, makeService, type ServiceWorld, TENANT, USER } from '../../support/service.mts';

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

/** Sets the row times of a payment, `ago` milliseconds before `now`. */
async function age(id: string, now: Date, ago: { created: number; updated?: number }): Promise<void> {
  const createdAt = new Date(now.getTime() - ago.created);
  await db
    .update(payments)
    .set({ createdAt, updatedAt: ago.updated === undefined ? createdAt : new Date(now.getTime() - ago.updated) })
    .where(eq(payments.id, id));
}

async function rowOf(id: string) {
  const [row] = await db.select().from(payments).where(eq(payments.id, id));
  return row;
}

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

  it('settles a late fill of closed payments created before reconcile.maxAgeMs and changed within lateFillMaxAgeMs', async () => {
    const world = makeService(db, DEPOSIT_DRIVER, { reconcile: { maxAgeMs: HOUR_MS, lateFillMaxAgeMs: 4 * HOUR_MS, batch: 100 } });
    const now = world.clock.date();
    const failed = await buyThenFail(world);
    const expired = await buy(world);
    await transition(db, 'payment', expired.payment, 'pending', 'expired');
    for (const id of [failed.payment.id, expired.payment.id]) await age(id, now, { created: 3 * HOUR_MS, updated: 2 * HOUR_MS });
    world.fake.setStatus(failed.ref, 'succeeded');
    world.fake.setStatus(expired.payment.providerRef as string, 'succeeded');
    expect(await world.service.reconcile(now)).toMatchObject({ checked: 2, changed: 2, errors: 0 });
    expect((await world.service.getOrder(TENANT, failed.order.id))?.state).toBe('paid');
    expect((await world.service.getOrder(TENANT, expired.order.id))?.state).toBe('paid');
  });

  it('leaves a closed payment unread once lateFillMaxAgeMs passed since its last change', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const now = world.clock.date();
    const failed = await buyThenFail(world);
    await age(failed.payment.id, now, { created: 3 * HOUR_MS, updated: 2 * HOUR_MS });
    world.fake.setStatus(failed.ref, 'succeeded');
    // Without lateFillMaxAgeMs the window is reconcile.maxAgeMs, 1 hour in this world.
    expect(await world.service.reconcile(now)).toMatchObject({ checked: 0, changed: 0 });
    expect((await world.service.getPayment(TENANT, failed.payment.id))?.state).toBe('failed');
  });

  it('gives the closed payments a batch of their own beside a full batch of open payments', async () => {
    const world = makeService(db, DEPOSIT_DRIVER, { reconcile: { maxAgeMs: HOUR_MS, batch: 1 } });
    const failed = await buyThenFail(world);
    const open = await buy(world);
    world.fake.setStatus(failed.ref, 'succeeded');
    world.fake.setStatus(open.payment.providerRef as string, 'succeeded');
    expect(await world.service.reconcile()).toMatchObject({ checked: 2, changed: 2 });
    expect((await world.service.getPayment(TENANT, open.payment.id))?.state).toBe('succeeded');
    expect((await world.service.getPayment(TENANT, failed.payment.id))?.state).toBe('succeeded');
  });

  it('reads the newest closed payment first, then the one checked least recently', async () => {
    const world = makeService(db, DEPOSIT_DRIVER, { reconcile: { maxAgeMs: HOUR_MS, batch: 1 } });
    const now = world.clock.date();
    const older = await buyThenFail(world);
    const newer = await buyThenFail(world);
    await age(older.payment.id, now, { created: 20 * 60_000, updated: 10 * 60_000 });
    await age(newer.payment.id, now, { created: 15 * 60_000, updated: 10 * 60_000 });
    await world.service.reconcile(now);
    expect((await rowOf(newer.payment.id))?.checkedAt).toEqual(now);
    expect((await rowOf(older.payment.id))?.checkedAt).toBeNull();
    const next = new Date(now.getTime() + 60_000);
    await world.service.reconcile(next);
    expect((await rowOf(older.payment.id))?.checkedAt).toEqual(next);
    expect((await rowOf(newer.payment.id))?.checkedAt).toEqual(now);
  });

  it('keeps updated_at of a polled payment, so the late fill window counts from its last change', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const now = world.clock.date();
    const failed = await buyThenFail(world);
    await age(failed.payment.id, now, { created: 50 * 60_000, updated: 40 * 60_000 });
    const before = await rowOf(failed.payment.id);
    expect(await world.service.reconcile(now)).toMatchObject({ checked: 1, changed: 0 });
    expect(await rowOf(failed.payment.id)).toMatchObject({ state: 'failed', updatedAt: before?.updatedAt, checkedAt: now });
  });

  it('leaves the failed payments of a polling driver without a deposit address unread', async () => {
    const world = makeService(db, { polling: true });
    const failed = await buyThenFail(world);
    world.fake.setStatus(failed.ref, 'succeeded');
    expect(await world.service.reconcile()).toMatchObject({ checked: 0, changed: 0 });
  });

  it('expires a confirming deposit payment older than reconcile.maxAgeMs and still settles its late fill', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const now = world.clock.date();
    const { order, payment } = await buy(world);
    const ref = payment.providerRef as string;
    world.fake.setStatus(ref, 'confirming');
    expect(await world.service.reconcile(now)).toMatchObject({ checked: 1, changed: 1 });
    await age(payment.id, now, { created: 2 * HOUR_MS, updated: 10 * 60_000 });
    expect(await world.service.reconcile(now)).toMatchObject({ checked: 0, expiredPayments: 1 });
    expect((await world.service.getPayment(TENANT, payment.id))?.state).toBe('expired');
    world.fake.setStatus(ref, 'succeeded');
    expect(await world.service.reconcile(now)).toMatchObject({ checked: 1, changed: 1 });
    expect((await world.service.getOrder(TENANT, order.id))?.state).toBe('paid');
  });

  it('leaves a confirming payment of a polling driver without a deposit address open', async () => {
    const world = makeService(db, { polling: true });
    const now = world.clock.date();
    const { payment } = await buy(world);
    world.fake.setStatus(payment.providerRef as string, 'confirming');
    expect(await world.service.reconcile(now)).toMatchObject({ checked: 1, changed: 1 });
    await age(payment.id, now, { created: 2 * HOUR_MS });
    expect(await world.service.reconcile(now)).toMatchObject({ expiredPayments: 0 });
    expect((await world.service.getPayment(TENANT, payment.id))?.state).toBe('confirming');
  });
});

describe('PaymentService.reconcile with the relay driver', () => {
  function relayWorld(requests: Exchange) {
    const http = recordedFetch([{ method: 'POST', url: RELAY_QUOTE_URL, file: 'relay/quote.json' }, requests]);
    const relay = new RelayPaymentDriver(RELAY, { fetch: http.fetch, clock, chain: seedChain(new FakeChainReader()) });
    const drivers = new PaymentManager({ default: 'relay', drivers: { relay: RELAY } }, createContainer());
    drivers.extend('relay', () => relay);
    return new PaymentService({ db, drivers, entitlements: new EntitlementService({ db, clock }), clock }, { reconcile: { maxAgeMs: HOUR_MS, batch: 100 }, orderTtlMs: HOUR_MS });
  }

  it('settles a refunded deposit when its fill arrives with no webhook, and keeps the quote id', async () => {
    const requests: Exchange = { method: 'GET', url: /^https:\/\/api\.relay\.link\/requests\/v3\?/, file: 'relay/requests.refund.json' };
    const service = relayWorld(requests);
    const { order, payment } = await service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Pro pack' });
    expect(payment).toMatchObject({ providerRef: DEPOSIT, checkout: { kind: 'deposit', quoteRequestId: fixture('relay/quote.json').requestId } });

    expect(await service.reconcile()).toMatchObject({ checked: 1, changed: 1, errors: 0 });
    expect((await service.getPayment(TENANT, payment.id))?.state).toBe('failed');

    requests.file = 'relay/requests.refund-then-fill.json';
    expect(await service.reconcile()).toMatchObject({ checked: 1, changed: 1, errors: 0 });
    expect(await service.getPayment(TENANT, payment.id)).toMatchObject({ state: 'succeeded', received: 999n, proof: `${CHAIN_ID}:${FILL}` });
    expect(await service.getOrder(TENANT, order.id)).toMatchObject({ state: 'paid', paidPaymentId: payment.id });
  });

  it('ends a Relay failure with no refund as expired once the payment is older than reconcile.maxAgeMs', async () => {
    const requests: Exchange = { method: 'GET', url: /^https:\/\/api\.relay\.link\/requests\/v3\?/, file: 'relay/requests.failure.json' };
    const service = relayWorld(requests);
    const now = clock.date();
    const { payment } = await service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Pro pack' });
    expect(await service.reconcile(now)).toMatchObject({ checked: 1, changed: 1, errors: 0 });
    expect((await service.getPayment(TENANT, payment.id))?.state).toBe('confirming');
    await age(payment.id, now, { created: 2 * HOUR_MS });
    expect(await service.reconcile(now)).toMatchObject({ checked: 0, expiredPayments: 1 });
    expect((await service.getPayment(TENANT, payment.id))?.state).toBe('expired');
  });
});
