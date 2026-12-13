import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claims, REFERRAL_REWARDS, rewardEarned, rewards, shareOf } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { RATES, type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
beforeEach(async () => {
  t = await rewardsApp();
});
afterEach(async () => {
  await t.close();
});

/** A payment of `minor` cents by `userId`. */
const pay = (userId: string, minor: number, paymentId: string = randomUUID()) =>
  t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: paymentId, sourceUserId: userId, bases: [{ kind: 'money', amount: minor, valueMinor: minor, currency: 'USD' }] });

const earned = async () => (await t.db.select().from(rewards)).map((r) => ({ earnerId: r.earnerId, depth: r.depth, amount: r.amount })).sort((a, b) => a.depth - b.depth);

describe('shareOf', () => {
  it('rounds a share down to a whole stored unit', () => {
    expect([shareOf(999, 1000), shareOf(10_000, 50), shareOf(19, 500)]).toEqual([99, 50, 0]);
  });
});

describe('RewardService.accrue', () => {
  it('pays the five users above the payer of a chain of six at the rate of each level', async () => {
    const ids = await insertChain(t.db, 6);
    await pay(ids[5] as string, 10_000);
    expect(await earned()).toEqual(RATES.map((rate, i) => ({ earnerId: ids[4 - i], depth: i + 1, amount: shareOf(10_000, rate) })));
  });

  it('pays nothing to the sixth user above the payer at depth five', async () => {
    const ids = await insertChain(t.db, 7);
    await pay(ids[6] as string, 10_000);
    expect((await earned()).map((r) => r.earnerId)).not.toContain(ids[0]);
  });

  it('writes nothing when one payment comes a second time', async () => {
    const ids = await insertChain(t.db, 3);
    const paymentId = randomUUID();
    await pay(ids[2] as string, 10_000, paymentId);
    expect(await pay(ids[2] as string, 10_000, paymentId)).toEqual([]);
    expect(await t.db.select().from(rewards)).toHaveLength(2);
  });

  it('emits one reward event per written reward in the transaction of the source', async () => {
    const ids = await insertChain(t.db, 3);
    const rows = await pay(ids[2] as string, 10_000);
    expect(await t.events(rewardEarned)).toEqual(rows.map((r) => expect.objectContaining({ rewardId: r.id, earnerId: r.earnerId, depth: r.depth, kind: 'money', amount: r.amount })));
  });

  it('refuses a kind that the share source does not give', async () => {
    const ids = await insertChain(t.db, 2);
    const accrue = t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: 'p1', sourceUserId: ids[1] as string, bases: [{ kind: 'points', amount: 5000 }] });
    await expect(accrue).rejects.toMatchObject({ code: 'referrals.reward.kind' });
  });

  it('refuses a share source that no module registered', async () => {
    const accrue = t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'spin', sourceId: 's1', sourceUserId: randomUUID(), bases: [] });
    await expect(accrue).rejects.toMatchObject({ code: 'referrals.share_source.unknown' });
  });

  it('pays nobody above a claim that is still pending', async () => {
    const ids = await insertChain(t.db, 3);
    await t.db.update(claims).set({ state: 'pending' });
    expect(await pay(ids[2] as string, 10_000)).toEqual([]);
  });
});

describe('RewardService.cancelSource', () => {
  it('cancels every live reward of a refunded payment', async () => {
    const ids = await insertChain(t.db, 3);
    const paymentId = randomUUID();
    await pay(ids[2] as string, 10_000, paymentId);
    expect(await t.app.get(REFERRAL_REWARDS).cancelSource(TENANT, 'payment', paymentId)).toBe(2);
    expect((await t.db.select().from(rewards)).every((r) => r.cancelledAt !== null)).toBe(true);
  });

  it('leaves the rewards of another payment live', async () => {
    const ids = await insertChain(t.db, 2);
    await pay(ids[1] as string, 10_000, 'kept');
    await pay(ids[1] as string, 10_000, 'refunded');
    await t.app.get(REFERRAL_REWARDS).cancelSource(TENANT, 'payment', 'refunded');
    expect((await t.db.select().from(rewards)).map((r) => [r.sourceId, r.cancelledAt === null]).sort()).toEqual([
      ['kept', true],
      ['refunded', false],
    ]);
  });
});
