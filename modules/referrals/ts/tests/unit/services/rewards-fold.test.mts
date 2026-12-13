import { randomUUID } from 'node:crypto';
import { pgError } from '@launchwrighthq/db';
import { and, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REFERRAL_REWARDS, REWARD_FOLDER, rewards, rewardTotals } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
beforeEach(async () => {
  t = await rewardsApp();
});
afterEach(async () => {
  await t.close();
});

const pay = (userId: string, minor: number, paymentId: string = randomUUID()) =>
  t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: paymentId, sourceUserId: userId, bases: [{ kind: 'money', amount: minor }] });

const totalsOf = async (userId: string) => {
  const [row] = await t.db.select().from(rewardTotals).where(eq(rewardTotals.userId, userId));
  return row === undefined ? undefined : { earned: row.earned, claimed: row.claimed, cancelled: row.cancelled };
};

/** The live reward sums per earner, as the fold must give them. */
async function liveSums(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const r of await t.db.select().from(rewards).where(isNull(rewards.cancelledAt))) out.set(r.earnerId, (out.get(r.earnerId) ?? 0) + r.amount);
  return out;
}

describe('RewardFolder.fold', () => {
  it('gives totals equal to the sums of the live rewards', async () => {
    const ids = await insertChain(t.db, 6);
    for (const [i, minor] of [7_919, 12_345, 100_000].entries()) await pay(ids[5 - i] as string, minor);
    expect(await t.app.get(REWARD_FOLDER).fold()).toBe((await t.db.select().from(rewards)).length);
    const totals = await t.db.select().from(rewardTotals);
    expect(new Map(totals.map((r) => [r.userId, r.earned - r.cancelled]))).toEqual(await liveSums());
  });

  it('folds each reward once when it runs twice', async () => {
    const ids = await insertChain(t.db, 3);
    await pay(ids[2] as string, 10_000);
    const folder = t.app.get(REWARD_FOLDER);
    await folder.fold();
    expect(await folder.fold()).toBe(0);
    expect(await totalsOf(ids[1] as string)).toEqual({ earned: 1000, claimed: 0, cancelled: 0 });
  });

  it('never counts a reward that a refund cancelled before the fold', async () => {
    const ids = await insertChain(t.db, 2);
    await pay(ids[1] as string, 10_000, 'p1');
    await t.app.get(REFERRAL_REWARDS).cancelSource(TENANT, 'payment', 'p1');
    expect(await t.app.get(REWARD_FOLDER).fold()).toBe(0);
    expect(await totalsOf(ids[0] as string)).toBeUndefined();
  });

  it('moves a folded reward that a refund cancelled to the cancelled total', async () => {
    const ids = await insertChain(t.db, 2);
    await pay(ids[1] as string, 10_000, 'p1');
    const folder = t.app.get(REWARD_FOLDER);
    await folder.fold();
    await t.app.get(REFERRAL_REWARDS).cancelSource(TENANT, 'payment', 'p1');
    await folder.fold();
    expect(await totalsOf(ids[0] as string)).toEqual({ earned: 1000, claimed: 0, cancelled: 1000 });
  });

  it('cancels no more than the earner has still to claim', async () => {
    // The earner claimed 600 of 1000 before the refund: the claimed part stays paid.
    const ids = await insertChain(t.db, 2);
    await pay(ids[1] as string, 10_000, 'p1');
    const folder = t.app.get(REWARD_FOLDER);
    await folder.fold();
    await t.db.update(rewardTotals).set({ claimed: 600 }).where(eq(rewardTotals.userId, ids[0] as string));
    await t.app.get(REFERRAL_REWARDS).cancelSource(TENANT, 'payment', 'p1');
    await folder.fold();
    expect(await totalsOf(ids[0] as string)).toEqual({ earned: 1000, claimed: 600, cancelled: 400 });
  });
});

describe('referrals.reward_totals', () => {
  it('refuses a total whose claimed and cancelled parts pass the earned part', async () => {
    const ids = await insertChain(t.db, 2);
    await pay(ids[1] as string, 10_000);
    await t.app.get(REWARD_FOLDER).fold();
    const err = await t.db
      .update(rewardTotals)
      .set({ claimed: 1001 })
      .where(and(eq(rewardTotals.userId, ids[0] as string), eq(rewardTotals.kind, 'money')))
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(pgError(err)).toEqual({ code: '23514', constraint: 'referrals_reward_totals_left_nonnegative' });
  });
});
