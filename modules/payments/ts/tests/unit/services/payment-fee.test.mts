// The fee of a payment: from the driver, else from the project's hook, stored and put in
// payments.settled. A fee that cannot be right is left out.
import { currentTenant, type Db } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FakeWebhookBody, type Money, type PaymentFeeHook, payments } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { deliver, makeService, outbox, type ServiceWorld, USER } from '../../support/service.mts';

let db: Db;

beforeEach(async () => {
  db = await createPaymentsTestDb();
});

afterEach(async () => {
  await db.close();
});

const usd = (minor: bigint): Money => ({ currency: 'USD', minor });

/** A paid 10 USD order. `fee` is what the provider names, `hook` what the project binds. */
async function pay(world: ServiceWorld, fee?: FakeWebhookBody['fee']) {
  const { payment } = await world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 1000 }, title: 'Pro pack', features: [{ feature: 'pro' }] });
  await deliver(world, { id: 'evt_1', type: 'payment.updated', providerRef: payment.providerRef as string, status: 'succeeded', amount: { currency: 'USD', minor: '1000' }, ...(fee ? { fee } : {}) });
  const [row] = await db.select({ fee: payments.fee, state: payments.state }).from(payments).where(eq(payments.id, payment.id));
  const event = (await outbox(db)).find((e) => e.name === 'payments.settled');
  return { stored: row, sent: event?.payload.fee };
}

const withHook = (hook: PaymentFeeHook): ServiceWorld => makeService(db, {}, {}, { fee: hook });

describe('the fee of a settled payment', () => {
  it('is the fee that the driver names, before the hook', async () => {
    const world = withHook(() => usd(99n));
    expect(await pay(world, { currency: 'USD', minor: '59' })).toEqual({ stored: { fee: 59n, state: 'succeeded' }, sent: { currency: 'USD', minor: '59' } });
  });

  it('is the fee of the hook, which gets the driver and the price, when the driver names none', async () => {
    const seen: unknown[] = [];
    const world = withHook(({ driver, amount }) => {
      seen.push({ driver, amount });
      return usd(amount.minor / 10n);
    });
    expect(await pay(world)).toEqual({ stored: { fee: 100n, state: 'succeeded' }, sent: { currency: 'USD', minor: '100' } });
    expect(seen).toEqual([{ driver: 'fake', amount: usd(1000n) }]);
  });

  it('runs the hook as the tenant of the payment', async () => {
    const seen: unknown[] = [];
    const world = withHook(({ payment }) => {
      seen.push(currentTenant() === payment.tenantId);
      return null;
    });
    await pay(world);
    expect(seen).toEqual([true]);
  });

  it('is null when neither names one', async () => {
    expect(await pay(withHook(() => null))).toEqual({ stored: { fee: null, state: 'succeeded' }, sent: null });
  });

  it.each([
    ['another currency', { currency: 'EUR', minor: 50n }],
    ['a negative fee', { currency: 'USD', minor: -1n }],
    ['a fee above the price', { currency: 'USD', minor: 1001n }],
  ])('leaves out %s, logs it, and still settles', async (_name, fee) => {
    const world = withHook(() => fee);
    expect(await pay(world)).toEqual({ stored: { fee: null, state: 'succeeded' }, sent: null });
    expect(world.lines.map((l) => l.msg)).toContain('payments.fee.refused');
  });
});

describe('the fee of a renewal and of a stored event', () => {
  it('is on the payment row of the renewal charge', async () => {
    const world = makeService(db);
    const sub = await world.service.subscribe({ subject: USER, price: { currency: 'USD', minor: 1000 }, title: 'Pro', features: [{ feature: 'pro' }], periodDays: 30 });
    const ref = sub.payment.providerRef as string;
    await deliver(world, { id: 'evt_first', type: 'payment.updated', providerRef: ref, status: 'succeeded', amount: { currency: 'USD', minor: '1000' }, subscription: { ref: 'sub_1', state: 'active' } });
    await deliver(world, {
      id: 'evt_renewal',
      type: 'payment.updated',
      chargeRef: 'ch_2',
      status: 'succeeded',
      renewal: true,
      amount: { currency: 'USD', minor: '1000' },
      fee: { currency: 'USD', minor: '59' },
      subscription: { ref: 'sub_1', state: 'active' },
    } as FakeWebhookBody);
    const settled = (await outbox(db)).filter((e) => e.name === 'payments.settled').map((e) => [e.payload.renewal, e.payload.fee]);
    expect(settled).toEqual([
      [false, null],
      [true, { currency: 'USD', minor: '59' }],
    ]);
  });

  it('survives the store of the event', async () => {
    const world = makeService(db, {}, { events: { store: true, maxAttempts: 2, backoffMs: [60_000], batch: 10 } });
    expect((await pay(world, { currency: 'USD', minor: '59' })).stored?.fee).toBe(59n);
  });
});
