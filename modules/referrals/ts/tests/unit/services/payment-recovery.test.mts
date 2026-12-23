// The rewards beside the real `payments` module on its fake driver. The relay of the outbox is off, so
// every payment event is lost unless a test sends it, and the recovery writes what the events missed.
import { type FakePaymentDriver, type FakeWebhookBody, PAYMENT_DRIVERS, PAYMENTS, payments } from '@launchwrighthq/payments';
import * as peer from '@launchwrighthq/payments';
import { INTERVALS } from '@launchwrighthq/queue';
import { fakeClock, type FakeClock } from '@launchwrighthq/kernel/testing';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claims, RECOVER_TASK, recoverRewards, REFERRAL_REWARDS, rewards, sourceReversals } from '../../../src/index.mts';
import { insertClaim } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { type RewardsApp, rewardsApp } from '../../support/rewards.mts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let t: RewardsApp;
let clock: FakeClock;
let inviter: string;
let friend: string;
let seq = 0;

beforeEach(async () => {
  // `payments` stamps the last change of a payment with the system clock, so the app starts at that time.
  clock = fakeClock(new Date().toISOString());
  t = await rewardsApp({ clock, payments: { default: 'fake', drivers: { fake: {} } } });
  inviter = await t.signUp('inviter');
  friend = await t.signUp('friend');
  const claimedAt = new Date(clock.now() - DAY);
  await insertClaim(t.db, { inviterId: inviter, inviteeId: friend, state: 'confirmed', claimedAt, settledAt: claimedAt });
  // Ahead of the system clock for the whole test, so each change is inside the window.
  clock.set(new Date(clock.now() + HOUR).toISOString());
});
afterEach(async () => {
  await t.close();
});

const deliver = (body: Omit<FakeWebhookBody, 'id' | 'type'>) => {
  const fake = t.app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
  const signed = fake.sign({ id: `evt_${(seq += 1)}`, type: 'payment.updated', ...body }, clock.date());
  return t.app.get(PAYMENTS).handleWebhook('fake', signed.raw, signed.headers);
};
const usd = (minor: number) => ({ currency: 'USD', minor: String(minor) });

interface Sale {
  id: string;
  charge: string;
}

async function buy(userId = friend, minor = 10_000): Promise<Sale> {
  const charge = `ch_${(seq += 1)}`;
  const { payment } = await t.app.get(PAYMENTS).checkout({ subject: { tenantId: TENANT, type: 'user', id: userId }, price: { currency: 'USD', minor }, title: 'Pro pack', features: [{ feature: 'pro' }] });
  await deliver({ providerRef: payment.providerRef as string, chargeRef: charge, status: 'succeeded', amount: usd(minor) });
  return { id: payment.id, charge };
}

const refund = (s: Sale, minor: number) => deliver({ chargeRef: s.charge, status: 'refunded', refund: { ref: `re_${(seq += 1)}`, amount: usd(minor) } });
const dispute = (s: Sale, state: 'open' | 'won' | 'lost', ref = 'dp') => deliver({ chargeRef: s.charge, status: 'disputed', dispute: { ref: `${ref}_${s.id}`, state } });
/** What the settled event writes. */
const settle = (s: Sale) =>
  t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: s.id, sourceUserId: friend, bases: [{ kind: 'money', amount: 10_000, valueMinor: 10_000, currency: 'USD' }] });

const run = (lookbackMs = 2 * DAY) =>
  recoverRewards({ db: t.db, peer, reader: () => t.app.get(PAYMENTS), rewards: () => t.app.get(REFERRAL_REWARDS), clock, currency: 'USD', lookbackMs });

/** Each reward as its earner, what it is worth and whether a dispute holds it. */
const worth = async () =>
  (await t.db.select().from(rewards).orderBy(asc(rewards.createdAt))).map((r) => [r.earnerId, r.cancelledAt === null ? r.amount - r.reducedAmount : 0, r.heldAt !== null]);

const STORIES: Array<{ name: string; steps: Array<(s: Sale) => Promise<unknown>>; left: number; held: boolean }> = [
  { name: 'a settlement', steps: [], left: 1_000, held: false },
  { name: 'a partial refund', steps: [(s) => refund(s, 3_000)], left: 700, held: false },
  { name: 'an open dispute', steps: [(s) => dispute(s, 'open')], left: 1_000, held: true },
  { name: 'a won dispute', steps: [(s) => dispute(s, 'open'), (s) => dispute(s, 'won')], left: 1_000, held: false },
];

describe('recoverRewards', () => {
  it.each(STORIES)('writes the reward when every event was lost: $name', async ({ steps, left, held }) => {
    const sale = await buy();
    for (const step of steps) await step(sale);
    clock.set(new Date(clock.now() + 60_000).toISOString());
    expect(await run()).toBe(1);
    expect(await worth()).toEqual([[inviter, left, held]]);
    expect(await run()).toBe(0);
  });

  it.each([
    ...STORIES.slice(1),
    { name: 'a full refund', steps: [(s: Sale) => refund(s, 10_000)], left: 0, held: false },
    { name: 'a lost dispute', steps: [(s: Sale) => dispute(s, 'open'), (s: Sale) => dispute(s, 'lost')], left: 0, held: false },
  ])('changes the reward when only the later events were lost: $name', async ({ steps, left, held }) => {
    const sale = await buy();
    await settle(sale);
    expect(await run()).toBe(0);
    for (const step of steps) await step(sale);
    await run();
    expect(await worth()).toEqual([[inviter, left, held]]);
    expect(await run()).toBe(0);
  });

  it('frees a reward whose won event was lost before a second dispute was won', async () => {
    const sale = await buy();
    await settle(sale);
    await t.app.get(REFERRAL_REWARDS).holdSource(TENANT, 'payment', sale.id, 'older');
    await dispute(sale, 'open');
    await dispute(sale, 'won');
    expect(await run()).toBe(1);
    expect(await worth()).toEqual([[inviter, 1_000, false]]);
    expect(await run()).toBe(0);
  });

  it('gives nothing for a refunded payment, a stranger, a payment before the claim and one before a merge', async () => {
    const back = await buy();
    await refund(back, 10_000);
    await buy(await t.signUp('stranger'));
    const early = await buy();
    await t.db.update(payments).set({ settledAt: new Date(clock.now() - 2 * DAY + HOUR) }).where(eq(payments.id, early.id));
    expect(await run()).toBe(0);
    await buy();
    await t.db.update(claims).set({ recoverFrom: new Date(clock.now() + 1_000) });
    expect(await run()).toBe(0);
    expect(await worth()).toEqual([]);
  });

  it('writes the reward of a lost payment that came before the sweep confirmed the claim', async () => {
    const sale = await buy();
    await t.db.update(claims).set({ settledAt: new Date(clock.now() + 60_000) });
    expect(await run()).toBe(1);
    expect((await t.db.select().from(rewards)).map((r) => [r.earnerId, r.sourceId])).toEqual([[inviter, sale.id]]);
  });

  it('gives nothing for a payment before the release of a held claim, or before the confirm of a partner link', async () => {
    await buy();
    const later = new Date(clock.now() + 60_000);
    await t.db.update(claims).set({ settledAt: later, releasedAt: later });
    expect(await run()).toBe(0);
    await t.db.update(claims).set({ releasedAt: null, partnerLinkId: inviter });
    expect(await run()).toBe(0);
  });

  it('reads a payment that gives no reward once', async () => {
    const sale = await buy(friend, 5);
    expect(await run()).toBe(1);
    expect(await worth()).toEqual([]);
    expect((await t.db.select().from(sourceReversals)).map((r) => [r.sourceId, r.checkedAt !== null, r.reversedAt])).toEqual([[sale.id, true, null]]);
    expect(await run()).toBe(0);
  });

  it('writes the other payments when one fails, and then names the failed one', async () => {
    const [bad, good] = [await buy(), await buy()];
    const service = t.app.get(REFERRAL_REWARDS);
    const failing = Object.create(service, {
      accrue: { value: (input: { sourceId: string }, opts: object) => (input.sourceId === bad.id ? Promise.reject(new Error('no')) : service.accrue(input as never, opts)) },
    });
    const work = recoverRewards({ db: t.db, peer, reader: () => t.app.get(PAYMENTS), rewards: () => failing, clock, currency: 'USD', lookbackMs: DAY });
    await expect(work).rejects.toMatchObject({ code: 'referrals.recovery.failed', context: { done: 1, payments: [bad.id] } });
    expect((await t.db.select().from(rewards)).map((r) => r.sourceId)).toEqual([good.id]);
  });
});

describe('the recovery task', () => {
  it('runs in an app with payments, and not in one without', async () => {
    expect(t.app.get(INTERVALS).names).toContain(RECOVER_TASK);
    const bare = await rewardsApp();
    try {
      expect(bare.app.get(INTERVALS).names).not.toContain(RECOVER_TASK);
    } finally {
      await bare.close();
    }
  });
});
