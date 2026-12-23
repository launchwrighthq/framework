import { randomUUID } from 'node:crypto';
import { OUTBOX } from '@launchwrighthq/queue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PAYMENT_REFUNDED_EVENT, PAYMENT_SETTLED_EVENT, paymentBase, rewards, type SettledPayment, shareOf } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { RATES, type RewardsApp, rewardsApp } from '../../support/rewards.mts';

const settled = (userId: string, minor: string, over: Partial<SettledPayment> = {}): SettledPayment => ({
  paymentId: randomUUID(),
  amount: { currency: 'USD', minor },
  subject: { type: 'user', id: userId },
  duplicate: false,
  trial: false,
  ...over,
});

describe('paymentBase', () => {
  it('gives the amount of a payment of a user in the currency', () => {
    expect(paymentBase(settled('u1', '4999'), 'USD')).toBe(4999);
  });

  it.each([
    ['an organisation payment', { subject: { type: 'org' as const, id: 'o1' } }],
    ['a duplicate payment', { duplicate: true }],
    ['a free trial', { trial: true }],
    ['a payment that was reversed before it settled', { reversed: true }],
    ['a payment in another currency', { amount: { currency: 'EUR', minor: '4999' } }],
  ])('gives no base for %s', (_case, over) => {
    expect(paymentBase(settled('u1', '4999', over), 'USD')).toBeNull();
  });
});

describe('paymentShareSource', () => {
  let t: RewardsApp;
  beforeEach(async () => {
    t = await rewardsApp();
  });
  afterEach(async () => {
    await t.close();
  });

  /** Writes one payments event and runs the relay, as the outbox job does. */
  async function deliver(name: string, payload: unknown): Promise<void> {
    const box = t.app.get(OUTBOX);
    await box.write(t.db, { name, tenantId: TENANT, payload });
    await box.relay();
  }

  it('writes the rewards of a settled payment of a user', async () => {
    const ids = await insertChain(t.db, 2);
    const payment = settled(ids[1] as string, '10000');
    await deliver(PAYMENT_SETTLED_EVENT, payment);
    expect((await t.db.select().from(rewards)).map((r) => ({ earnerId: r.earnerId, sourceId: r.sourceId, kind: r.kind, amount: r.amount, valueMinor: r.valueMinor, currency: r.currency }))).toEqual([
      { earnerId: ids[0], sourceId: payment.paymentId, kind: 'money', amount: shareOf(10_000, RATES[0] as number), valueMinor: shareOf(10_000, RATES[0] as number), currency: 'USD' },
    ]);
  });

  it('cancels the rewards of a payment on its refund', async () => {
    const ids = await insertChain(t.db, 2);
    const payment = settled(ids[1] as string, '10000');
    await deliver(PAYMENT_SETTLED_EVENT, payment);
    await deliver(PAYMENT_REFUNDED_EVENT, { paymentId: payment.paymentId });
    expect((await t.db.select().from(rewards)).map((r) => r.cancelledAt !== null)).toEqual([true]);
  });
});
