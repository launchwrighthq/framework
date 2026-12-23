import { randomUUID } from 'node:crypto';
import { OUTBOX } from '@launchwrighthq/queue';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REFERRAL_REWARDS, REWARD_CLAIMS, REWARD_FOLDER, REWARD_READER, rewards, rewardTotals } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
beforeAll(async () => {
  t = await rewardsApp();
});
afterAll(async () => {
  await t.close();
});

const PRICE = 10_000;
const usd = (minor: number) => ({ currency: 'USD', minor: String(minor) });

type Step = 'settled' | 'refund 30%' | 'refund 40%, 70% in all' | 'refund of the rest' | 'dispute opened' | 'dispute won' | 'dispute lost';

interface Event {
  name: string;
  payload: Record<string, unknown>;
}

const refund = (paymentId: string, refundRef: string, minor: number, total: number): Event => ({
  name: 'payments.refunded',
  payload: { paymentId, refundRef, amount: usd(minor), refundedTotal: usd(total), paymentAmount: usd(PRICE), full: total >= PRICE },
});
const dispute = (paymentId: string, state: string, disputeRef = 'dp-1'): Event => ({
  name: 'payments.disputed',
  payload: { paymentId, disputeRef, state, refundedTotal: usd(0), paymentAmount: usd(PRICE) },
});

/** The event of each step, as `payments` writes it. */
const EVENTS: Record<Step, (paymentId: string, userId: string) => Event> = {
  settled: (paymentId, id) => ({ name: 'payments.settled', payload: { paymentId, amount: usd(PRICE), subject: { type: 'user', id }, duplicate: false, trial: false, reversed: false } }),
  'refund 30%': (paymentId) => refund(paymentId, 'r-1', 3000, 3000),
  'refund 40%, 70% in all': (paymentId) => refund(paymentId, 'r-2', 4000, 7000),
  'refund of the rest': (paymentId) => refund(paymentId, 'r-3', 7000, PRICE),
  'dispute opened': (paymentId) => dispute(paymentId, 'open'),
  'dispute won': (paymentId) => dispute(paymentId, 'won'),
  'dispute lost': (paymentId) => dispute(paymentId, 'lost'),
};

async function deliver(event: Event): Promise<void> {
  const box = t.app.get(OUTBOX);
  await box.write(t.db, { name: event.name, tenantId: TENANT, payload: event.payload });
  await box.relay();
}

function ordersOf<T>(steps: readonly T[]): T[][] {
  if (steps.length <= 1) return [[...steps]];
  return steps.flatMap((s, i) => ordersOf([...steps.slice(0, i), ...steps.slice(i + 1)]).map((rest) => [s, ...rest]));
}

async function left(userId: string): Promise<{ toClaim: number; held: number }> {
  const [r] = await t.db.select().from(rewardTotals).where(and(eq(rewardTotals.userId, userId), eq(rewardTotals.kind, 'money')));
  return r === undefined ? { toClaim: 0, held: 0 } : { toClaim: r.earned - r.claimed - r.cancelled - r.held, held: r.held };
}

const pair = async () => (await insertChain(t.db, 2)) as [string, string];

/** Delivers `steps` for a new payment, with a fold after each one or one fold at the end. */
async function run(steps: readonly Step[], foldEach: boolean): Promise<{ toClaim: number; held: number }> {
  const [inviter, payer] = await pair();
  const paymentId = randomUUID();
  for (const step of steps) {
    await deliver(EVENTS[step](paymentId, payer));
    if (foldEach) await t.app.get(REWARD_FOLDER).fold();
  }
  await t.app.get(REWARD_FOLDER).fold();
  return left(inviter);
}

// The inviter earns 10% of 10 000, so 1000.
const CASES: Array<{ steps: Step[]; toClaim: number; held: number }> = [
  { steps: ['settled', 'refund 30%'], toClaim: 700, held: 0 },
  { steps: ['settled', 'refund 30%', 'refund 40%, 70% in all'], toClaim: 300, held: 0 },
  { steps: ['settled', 'refund 30%', 'refund of the rest'], toClaim: 0, held: 0 },
  { steps: ['settled', 'dispute opened'], toClaim: 0, held: 1000 },
  { steps: ['settled', 'dispute opened', 'dispute won'], toClaim: 1000, held: 0 },
  { steps: ['settled', 'dispute opened', 'dispute lost'], toClaim: 0, held: 0 },
  { steps: ['settled', 'refund 30%', 'dispute opened'], toClaim: 0, held: 700 },
  { steps: ['settled', 'refund 30%', 'dispute opened', 'dispute won'], toClaim: 700, held: 0 },
  { steps: ['settled', 'refund 30%', 'dispute opened', 'dispute lost'], toClaim: 0, held: 0 },
];

describe('the reward of a payment that money goes back from', () => {
  it.each(CASES)('is $toClaim to claim and $held held after every order of $steps', async ({ steps, toClaim, held }) => {
    const wrong: unknown[] = [];
    for (const order of ordersOf(steps)) {
      for (const foldEach of [true, false]) {
        const got = await run(order, foldEach);
        if (got.toClaim !== toClaim || got.held !== held) wrong.push({ order, foldEach, got });
      }
    }
    expect(wrong).toEqual([]);
  });

  it('is nothing when the settlement says that the payment was reversed before it', async () => {
    const [, payer] = await pair();
    const paymentId = randomUUID();
    const settled = EVENTS.settled(paymentId, payer);
    await deliver({ ...settled, payload: { ...settled.payload, reversed: true } });
    expect(await t.db.select().from(rewards).where(eq(rewards.sourceId, paymentId))).toEqual([]);
  });

  it('stays held while a second dispute of the payment is open', async () => {
    const [inviter, payer] = await pair();
    const paymentId = randomUUID();
    for (const event of [EVENTS.settled(paymentId, payer), dispute(paymentId, 'open'), dispute(paymentId, 'open', 'dp-2'), dispute(paymentId, 'won')]) await deliver(event);
    await t.app.get(REWARD_FOLDER).fold();
    expect(await left(inviter)).toEqual({ toClaim: 0, held: 1000 });
  });

  it('counts with its reduced amount in the sums by person and level', async () => {
    const [inviter, payer] = await pair();
    const paymentId = randomUUID();
    await deliver(EVENTS.settled(paymentId, payer));
    await deliver(EVENTS['refund 30%'](paymentId, payer));
    const reader = t.app.get(REWARD_READER);
    expect([Object.fromEntries(await reader.bySource(TENANT, inviter)), Object.fromEntries(await reader.byLevel(TENANT, inviter))]).toEqual([{ [payer]: { money: 700 } }, { 1: { money: 700 } }]);
  });
});

describe('the claim of a reward whose source changes', () => {
  /** A folded reward of 5 points, and its earner. */
  async function pointsReward(sourceId: string): Promise<string> {
    const [inviter, payer] = await pair();
    await t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'game', sourceId, sourceUserId: payer, bases: [{ kind: 'points', amount: 50_000 }] });
    await t.app.get(REWARD_FOLDER).fold();
    return inviter;
  }
  const claim = async (userId: string, key: string) => (await t.app.get(REWARD_CLAIMS).claim(TENANT, userId, key)).amounts;

  it('pays nothing while a dispute is open, before and after the fold, and pays when it is won', async () => {
    const service = t.app.get(REFERRAL_REWARDS);
    const sourceId = randomUUID();
    const inviter = await pointsReward(sourceId);
    await service.holdSource(TENANT, 'game', sourceId, 'dp-1');
    const beforeFold = await claim(inviter, 'k1');
    await t.app.get(REWARD_FOLDER).fold();
    const afterFold = await claim(inviter, 'k2');
    await service.releaseSource(TENANT, 'game', sourceId, 'dp-1');
    await t.app.get(REWARD_FOLDER).fold();
    expect([beforeFold, afterFold, await claim(inviter, 'k3')]).toEqual([{}, {}, { points: 5000 }]);
  });

  it('pays the reduced amount after a part refund that no fold has read', async () => {
    const sourceId = randomUUID();
    const inviter = await pointsReward(sourceId);
    await t.app.get(REFERRAL_REWARDS).reduceSource(TENANT, 'game', sourceId, { refundedMinor: 4n, ofMinor: 10n });
    expect(await claim(inviter, 'k1')).toEqual({ points: 3000 });
  });

  it('leaves a claimed reward paid after a dispute, a part refund and a lost dispute', async () => {
    const service = t.app.get(REFERRAL_REWARDS);
    const sourceId = randomUUID();
    const inviter = await pointsReward(sourceId);
    await claim(inviter, 'k1');
    const changes = [
      () => service.holdSource(TENANT, 'game', sourceId, 'dp-1'),
      () => service.reduceSource(TENANT, 'game', sourceId, { refundedMinor: 1n, ofMinor: 2n }),
      () => service.cancelSource(TENANT, 'game', sourceId),
    ];
    const totals: unknown[] = [];
    for (const change of changes) {
      await change();
      await t.app.get(REWARD_FOLDER).fold();
      const [r] = await t.db.select().from(rewardTotals).where(eq(rewardTotals.userId, inviter));
      totals.push([r?.earned, r?.claimed, r?.cancelled, r?.held]);
    }
    expect(totals).toEqual(changes.map(() => [5000, 5000, 0, 0]));
  });
});
