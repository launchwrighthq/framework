import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claims, REFERRAL_CLAIMS, REFERRAL_REWARDS, referralConfirmed, rewardEarned, rewards, shareOf, sourceReversals } from '../../../src/index.mts';
import { insertChain, insertClaim } from '../../../src/testing/index.mts';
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

describe('RewardService.accrue with a pending claim', () => {
  const invite = async (o: Parameters<typeof insertClaim>[1] = {}) => {
    const friend = await t.signUp(`friend-${randomUUID()}`);
    return { friend, claim: await insertClaim(t.db, { inviteeId: friend, ...o }) };
  };
  const stateOf = async (claimId: string) => (await t.app.get(REFERRAL_CLAIMS).get(TENANT, claimId)).state;

  it('confirms the claim of a payer that qualifies and pays the inviter', async () => {
    const { friend, claim } = await invite();
    expect((await pay(friend, 10_000)).map((r) => [r.earnerId, r.depth])).toEqual([[claim.inviterId, 1]]);
    expect(await stateOf(claim.id)).toBe('confirmed');
    expect(await t.events(referralConfirmed)).toEqual([expect.objectContaining({ claimId: claim.id })]);
  });

  it('confirms the pending claim of the inviter too, so the level above earns', async () => {
    const { friend: inviter, claim: above } = await invite();
    const { friend } = await invite({ inviterId: inviter });
    expect((await pay(friend, 10_000)).map((r) => [r.earnerId, r.depth])).toEqual([
      [inviter, 1],
      [above.inviterId, 2],
    ]);
  });

  it('confirms in the transaction of the payment, so a rollback keeps the claim pending', async () => {
    const { friend, claim } = await invite();
    const failed = t.db.transaction(async (tx) => {
      const rows = await t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: 'p1', sourceUserId: friend, bases: [{ kind: 'money', amount: 10_000 }] }, { tx });
      throw new Error(`rolled back ${rows.length} reward`);
    });
    await expect(failed).rejects.toThrow('rolled back 1 reward');
    expect(await stateOf(claim.id)).toBe('pending');
  });

  it.each([
    { name: 'is held', o: { state: 'held' }, state: 'held' },
    { name: 'came through a partner link', o: { partnerLinkId: randomUUID() }, state: 'pending' },
    { name: 'is older than the claim window', o: { claimedAt: new Date('2020-01-01T00:00:00Z') }, state: 'pending' },
  ])('leaves a claim that $name, and pays nobody', async ({ o, state }) => {
    const { friend, claim } = await invite(o);
    expect(await pay(friend, 10_000)).toEqual([]);
    expect(await stateOf(claim.id)).toBe(state);
  });

  it('marks a payment that came before its payer qualified, so the recovery does not pay it later', async () => {
    const { inviteeId } = await insertClaim(t.db);
    await pay(inviteeId, 10_000, 'early');
    expect((await t.db.select().from(sourceReversals)).map((r) => [r.sourceId, r.checkedAt !== null])).toEqual([['early', true]]);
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
