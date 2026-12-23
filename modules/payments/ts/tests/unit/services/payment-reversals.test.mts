// Refunds and disputes in each order: the outbox key of a payment, the mark of a settlement that
// comes after its reversal, a refund during a dispute, and a dispute that is decided before it opens.
import type { Db } from '@launchwrighthq/db';
import { outboxEvents } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FakeWebhookBody, payments, providerEvents } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { deliver, makeService, outbox, type ServiceWorld, TENANT, USER } from '../../support/service.mts';

const EVENTS = { store: true, maxAttempts: 2, backoffMs: [60_000], batch: 10 };

let db: Db;
let world: ServiceWorld;

beforeEach(async () => {
  db = await createPaymentsTestDb();
  world = makeService(db);
});

afterEach(async () => {
  await db.close();
});

function buy() {
  return world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 1000 }, title: 'Pro pack', features: [{ feature: 'pro' }] });
}

function paid(ref: string): FakeWebhookBody {
  return { id: `evt_paid_${ref}`, type: 'payment.updated', providerRef: ref, chargeRef: 'ch_1', status: 'succeeded', amount: { currency: 'USD', minor: '1000' } };
}

function refund(ref: string, minor: number): FakeWebhookBody {
  return { id: `evt_${ref}`, type: 'payment.updated', chargeRef: 'ch_1', status: 'refunded', refund: { ref, amount: { currency: 'USD', minor: String(minor) } } };
}

function dispute(state: 'open' | 'won' | 'lost'): FakeWebhookBody {
  return { id: `evt_dispute_${state}`, type: 'payment.updated', chargeRef: 'ch_1', status: 'disputed', dispute: { ref: 'dp_1', state } };
}

async function settled() {
  const started = await buy();
  await deliver(world, paid(started.payment.providerRef as string));
  return started.payment;
}

const payloads = async (name: string) => (await outbox(db)).filter((e) => e.name === name).map((e) => e.payload);

describe('the outbox rows of one payment', () => {
  it('share one ordering key, so a refund never overtakes its settlement', async () => {
    const payment = await settled();
    await deliver(world, refund('re_1', 300));
    await deliver(world, dispute('open'));
    const rows = await db.select({ name: outboxEvents.name, key: outboxEvents.orderingKey }).from(outboxEvents).orderBy(outboxEvents.name);
    expect(rows).toEqual([
      { name: 'payments.checkout_started', key: null },
      { name: 'payments.disputed', key: `payment:${payment.id}` },
      { name: 'payments.refunded', key: `payment:${payment.id}` },
      { name: 'payments.settled', key: `payment:${payment.id}` },
    ]);
  });

  it('name the refunded total and the price on a refund and a lost dispute', async () => {
    await settled();
    await deliver(world, refund('re_1', 300));
    await deliver(world, refund('re_2', 200));
    await deliver(world, dispute('lost'));
    const usd = (minor: string) => ({ currency: 'USD', minor });
    expect(await payloads('payments.refunded')).toMatchObject([
      { refundRef: 're_1', refundedTotal: usd('300'), paymentAmount: usd('1000'), full: false },
      { refundRef: 're_2', refundedTotal: usd('500'), paymentAmount: usd('1000'), full: false },
    ]);
    expect(await payloads('payments.disputed')).toMatchObject([{ state: 'lost', refundedTotal: usd('1000'), paymentAmount: usd('1000') }]);
  });
});

describe('a settlement after its reversal', () => {
  beforeEach(() => {
    world = makeService(db, {}, { events: EVENTS });
  });

  it.each([
    ['a whole refund', refund('re_1', 1000), true],
    ['a part refund', refund('re_1', 400), false],
    ['a lost dispute', dispute('lost'), true],
    ['an open dispute', dispute('open'), false],
  ])('after %s carries reversed in payments.settled', async (_name, body, reversed) => {
    const { payment } = await buy();
    const ref = payment.providerRef as string;
    expect(await deliver(world, { ...body, providerRef: ref })).toBe('stored');
    expect(await deliver(world, paid(ref))).toBe('settled');
    expect(await payloads('payments.settled')).toMatchObject([{ paymentId: payment.id, reversed }]);
  });

  it('carries reversed false when nothing came before it', async () => {
    await settled();
    expect(await payloads('payments.settled')).toMatchObject([{ reversed: false }]);
  });

  it('takes a refund that used up its attempts back into the retry pass', async () => {
    const { payment } = await buy();
    const ref = payment.providerRef as string;
    await deliver(world, { ...refund('re_1', 1000), providerRef: ref });
    await world.clock.advance(60_000);
    await world.service.retryEvents(world.clock.date());
    expect((await db.select().from(providerEvents))[0]?.state).toBe('unmatched');
    await deliver(world, paid(ref));
    expect(await world.service.retryEvents(world.clock.date())).toMatchObject({ checked: 1, processed: 1 });
    expect(await world.service.getPayment(TENANT, payment.id)).toMatchObject({ state: 'refunded', refunded: 1000n });
  });
});

describe('refunds and disputes of one payment', () => {
  const stateOf = async (id: string) => (await db.select().from(payments).where(eq(payments.id, id)))[0];

  it('applies a part refund during an open dispute and keeps the payment disputed', async () => {
    const { id } = await settled();
    await deliver(world, dispute('open'));
    expect(await deliver(world, refund('re_1', 300))).toBe('refunded');
    expect(await stateOf(id)).toMatchObject({ state: 'disputed', refunded: 300n });
    await deliver(world, dispute('won'));
    expect(await stateOf(id)).toMatchObject({ state: 'partially_refunded', refunded: 300n });
  });

  it('applies a whole refund during an open dispute', async () => {
    const { id } = await settled();
    await deliver(world, dispute('open'));
    expect(await deliver(world, refund('re_1', 1000))).toBe('refunded');
    expect(await stateOf(id)).toMatchObject({ state: 'refunded', refunded: 1000n });
  });

  it('leaves a payment paid when its dispute is won before the open event comes', async () => {
    const { id } = await settled();
    await deliver(world, dispute('won'));
    expect(await deliver(world, dispute('open'))).toBe('already');
    expect((await stateOf(id))?.state).toBe('succeeded');
  });
});
