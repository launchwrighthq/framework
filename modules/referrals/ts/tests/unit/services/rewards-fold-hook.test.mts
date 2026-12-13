import { ACCOUNT_MERGER } from '@launchwrighthq/auth';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InviteCounterService, REFERRAL_REWARDS, rewards } from '../../../src/index.mts';
import { insertClaim } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
beforeEach(async () => {
  t = await rewardsApp();
});
afterEach(async () => {
  await t.close();
});

describe('referralsFoldHook', () => {
  it('cancels the rewards that the merged account earned', async () => {
    const merged = await t.signUp('merged');
    const keeper = await t.signUp('keeper');
    const payer = await t.signUp('payer');
    await insertClaim(t.db, { inviterId: merged, inviteeId: payer, state: 'confirmed' });
    await t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: 'p1', sourceUserId: payer, bases: [{ kind: 'money', amount: 10_000 }] });
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: merged, into: keeper, origin: 'console', actor: 'system' });
    expect((await t.db.select().from(rewards)).map((r) => ({ earnerId: r.earnerId, cancelled: r.cancelledAt !== null }))).toEqual([{ earnerId: merged, cancelled: true }]);
  });

  it('adds the invite counters of the merged account to the keeper', async () => {
    const merged = await t.signUp('merged');
    const keeper = await t.signUp('keeper');
    const counters = new InviteCounterService(t.db);
    await counters.add(TENANT, merged, 'opened');
    await counters.add(TENANT, merged, 'shared');
    await counters.add(TENANT, keeper, 'opened');
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: merged, into: keeper, origin: 'console', actor: 'system' });
    expect(await counters.counts(TENANT, keeper)).toEqual({ opened: 2, shared: 1 });
    expect(await counters.counts(TENANT, merged)).toEqual({ opened: 0, shared: 0 });
  });

  it('writes no reward for the merged account after the merge', async () => {
    const merged = await t.signUp('merged');
    const keeper = await t.signUp('keeper');
    const payer = await t.signUp('payer');
    await insertClaim(t.db, { inviterId: merged, inviteeId: payer, state: 'confirmed' });
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: merged, into: keeper, origin: 'console', actor: 'system' });
    expect(await t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: 'p2', sourceUserId: payer, bases: [{ kind: 'money', amount: 10_000 }] })).toEqual([]);
  });
});
