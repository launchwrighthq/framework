// Events that come in the wrong order or after the first charge: a refund before its settlement,
// renewal charges, disputes, and the stored events with a tombstone.
import type { Db } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FakeWebhookBody, orders, payments, providerEvents, reversals } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { deliver, failure, makeService, outbox, type ServiceWorld, USER } from '../../support/service.mts';

let db: Db;
let world: ServiceWorld;

beforeEach(async () => {
  db = await createPaymentsTestDb();
  world = makeService(db);
});

afterEach(async () => {
  await db.close();
});

const EVENTS = { store: true, maxAttempts: 3, backoffMs: [60_000], batch: 10 };

function buy() {
  return world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Pro pack', features: [{ feature: 'pro' }] });
}

function subscribe() {
  return world.service.subscribe({ subject: USER, price: { currency: 'USD', minor: 1500 }, title: 'Pro', periodDays: 30, features: [{ feature: 'pro' }] });
}

function paid(ref: string, over: Partial<FakeWebhookBody> = {}): FakeWebhookBody {
  return { id: `evt_paid_${ref}`, type: 'payment.updated', providerRef: ref, chargeRef: 'ch_1', status: 'succeeded', amount: { currency: 'USD', minor: '999' }, ...over };
}

function refund(over: Partial<FakeWebhookBody> = {}): FakeWebhookBody {
  return { id: 'evt_refund', type: 'payment.updated', chargeRef: 'ch_1', status: 'refunded', refund: { ref: 're_1', amount: { currency: 'USD', minor: '999' } }, ...over };
}

describe('PaymentService.apply', () => {
  it('refuses a refund before its settlement with payments.not_settled', async () => {
    const { payment } = await buy();
    const error = await failure(deliver(world, refund({ providerRef: payment.providerRef as string })));
    expect(error.code).toBe('payments.not_settled');
    expect((await db.select().from(payments))[0]?.state).toBe('pending');
  });

  it('keeps the event id of a refused refund, so the second delivery applies it', async () => {
    const { payment, order } = await buy();
    const ref = payment.providerRef as string;
    await failure(deliver(world, refund({ providerRef: ref })));
    expect(await deliver(world, paid(ref))).toBe('settled');
    expect(await deliver(world, refund({ providerRef: ref }))).toBe('refunded');
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0]?.state).toBe('refunded');
  });

  it('refuses a refund that names an unpaid order and no known payment', async () => {
    const { order } = await buy();
    const error = await failure(deliver(world, refund({ chargeRef: 'ch_unknown', orderId: order.id })));
    expect(error.code).toBe('payments.not_settled');
  });

  it('answers unknown for a refund that names nothing known', async () => {
    expect(await deliver(world, refund({ chargeRef: 'ch_nobody' }))).toBe('unknown');
  });
});

describe('PaymentService renewals', () => {
  async function paidSubscription() {
    const started = await subscribe();
    const ref = started.payment.providerRef as string;
    await deliver(world, paid(ref, { chargeRef: 'ch_first', amount: { currency: 'USD', minor: '1500' }, subscription: { ref: 'sub_1', state: 'active' } }));
    return started;
  }

  function renewal(over: Partial<FakeWebhookBody> = {}): FakeWebhookBody {
    return { id: 'evt_renew', type: 'payment.updated', chargeRef: 'ch_renew', status: 'succeeded', renewal: true, amount: { currency: 'USD', minor: '1500' }, subscription: { ref: 'sub_1', state: 'active' }, ...over };
  }

  it('writes a succeeded payment row for a renewal charge', async () => {
    const { order } = await paidSubscription();
    expect(await deliver(world, renewal())).toBe('settled');
    const rows = await db.select().from(payments).where(eq(payments.chargeRef, 'ch_renew'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orderId: order.id, state: 'succeeded', amount: 1500n, received: 1500n, providerRef: null });
    const settled = (await outbox(db)).filter((e) => e.name === 'payments.settled');
    expect(settled.map((e) => e.payload.renewal)).toEqual([false, true]);
  });

  it('writes one row when the same renewal charge comes under two event ids', async () => {
    await paidSubscription();
    expect(await deliver(world, renewal())).toBe('settled');
    expect(await deliver(world, renewal({ id: 'evt_renew_again' }))).toBe('already');
    expect(await db.select().from(payments).where(eq(payments.chargeRef, 'ch_renew'))).toHaveLength(1);
  });

  it('finds the renewal row for a refund of the renewal charge', async () => {
    const { payment } = await paidSubscription();
    await deliver(world, renewal());
    expect(await deliver(world, refund({ providerRef: payment.providerRef as string, chargeRef: 'ch_renew', refund: { ref: 're_r', amount: { currency: 'USD', minor: '1500' } } }))).toBe('refunded');
    const [renewed] = await db.select().from(payments).where(eq(payments.chargeRef, 'ch_renew'));
    const [first] = await db.select().from(payments).where(eq(payments.chargeRef, 'ch_first'));
    expect(renewed?.state).toBe('refunded');
    expect(first?.state).toBe('succeeded');
  });

  it('refuses a renewal of an order that is not paid yet with payments.not_settled', async () => {
    const { order } = await subscribe();
    const error = await failure(deliver(world, renewal({ orderId: order.id })));
    expect(error.code).toBe('payments.not_settled');
  });
});

describe('PaymentService disputes', () => {
  async function settled() {
    const started = await buy();
    await deliver(world, paid(started.payment.providerRef as string));
    return started;
  }

  function dispute(state: 'open' | 'won' | 'lost', id = `evt_dispute_${state}`): FakeWebhookBody {
    return { id, type: 'payment.updated', chargeRef: 'ch_1', status: 'disputed', dispute: { ref: 'dp_1', state } };
  }

  it('moves a paid payment to disputed and writes payments.disputed', async () => {
    const { payment } = await settled();
    expect(await deliver(world, dispute('open'))).toBe('disputed');
    expect((await db.select().from(payments).where(eq(payments.id, payment.id)))[0]?.state).toBe('disputed');
    expect((await outbox(db)).find((e) => e.name === 'payments.disputed')?.payload).toMatchObject({ paymentId: payment.id, disputeRef: 'dp_1', state: 'open' });
  });

  it('moves a won dispute back to succeeded', async () => {
    const { payment } = await settled();
    await deliver(world, dispute('open'));
    expect(await deliver(world, dispute('won'))).toBe('disputed');
    expect((await db.select().from(payments).where(eq(payments.id, payment.id)))[0]?.state).toBe('succeeded');
  });

  it('moves a won dispute after a partial refund back to partially_refunded', async () => {
    const { payment } = await settled();
    expect(await deliver(world, refund({ refund: { ref: 're_part', amount: { currency: 'USD', minor: '300' } } }))).toBe('refunded');
    await deliver(world, dispute('open'));
    expect(await deliver(world, dispute('won'))).toBe('disputed');
    expect((await db.select().from(payments).where(eq(payments.id, payment.id)))[0]).toMatchObject({ state: 'partially_refunded', refunded: 300n });
    expect((await outbox(db)).filter((e) => e.name === 'payments.disputed').map((e) => e.payload.state).sort()).toEqual(['open', 'won']);
  });

  it('refunds the order and revokes its entitlements on a lost dispute', async () => {
    const { order } = await settled();
    await deliver(world, dispute('open'));
    await deliver(world, dispute('lost'));
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0]?.state).toBe('refunded');
    expect(await world.entitlements.has(USER, 'pro')).toBe(false);
  });
});

describe('PaymentService stored events', () => {
  beforeEach(() => {
    world = makeService(db, {}, { events: EVENTS });
  });

  it('stores a refund before its settlement, answers stored and leaves a tombstone', async () => {
    const { payment } = await buy();
    expect(await deliver(world, refund({ providerRef: payment.providerRef as string }))).toBe('stored');
    expect(await db.select({ state: providerEvents.state, attempts: providerEvents.attempts }).from(providerEvents)).toEqual([{ state: 'retry', attempts: 1 }]);
    expect(await db.select({ ref: reversals.ref, kind: reversals.kind }).from(reversals)).toEqual([{ ref: 'ch_1', kind: 'refund' }]);
  });

  it('settles a tombstoned payment without granting its features', async () => {
    const { payment } = await buy();
    await deliver(world, refund({ providerRef: payment.providerRef as string }));
    expect(await deliver(world, paid(payment.providerRef as string))).toBe('settled');
    expect(await world.entitlements.has(USER, 'pro')).toBe(false);
  });

  it('applies the stored refund in the retry pass after the settlement', async () => {
    const { payment, order } = await buy();
    await deliver(world, refund({ providerRef: payment.providerRef as string }));
    await deliver(world, paid(payment.providerRef as string));
    await world.clock.advance(EVENTS.backoffMs[0] as number);
    expect(await world.service.retryEvents(world.clock.date())).toMatchObject({ checked: 1, processed: 1 });
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0]?.state).toBe('refunded');
    expect((await db.select().from(providerEvents).where(eq(providerEvents.eventId, 'evt_refund')))[0]).toMatchObject({ state: 'processed', outcome: 'refunded' });
  });

  it('marks a stored event unmatched after the last attempt', async () => {
    const { payment } = await buy();
    await deliver(world, refund({ providerRef: payment.providerRef as string }));
    for (let i = 1; i < EVENTS.maxAttempts; i += 1) {
      await world.clock.advance(EVENTS.backoffMs[0] as number);
      await world.service.retryEvents(world.clock.date());
    }
    expect((await db.select().from(providerEvents))[0]).toMatchObject({ state: 'unmatched', attempts: EVENTS.maxAttempts });
  });

  it('answers duplicate for a second delivery of a processed event', async () => {
    const { payment } = await buy();
    expect(await deliver(world, paid(payment.providerRef as string))).toBe('settled');
    expect(await deliver(world, paid(payment.providerRef as string))).toBe('duplicate');
  });
});
