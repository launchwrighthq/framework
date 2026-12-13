import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { foldTask, REFERRAL_REWARDS, rewards, rewardTotals } from '../../../src/index.mts';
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

describe('foldTask', () => {
  it('adds every unfolded reward to the totals of its earner', async () => {
    const ids = await insertChain(t.db, 3);
    await t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: 'p1', sourceUserId: ids[2] as string, bases: [{ kind: 'money', amount: 10_000 }] });
    await foldTask(t.app)({ signal: new AbortController().signal });
    const written = await t.db.select().from(rewards);
    expect({
      folded: written.every((r) => r.foldedAt !== null),
      totals: new Map((await t.db.select().from(rewardTotals)).map((r) => [r.userId, r.earned])),
    }).toEqual({ folded: true, totals: new Map(written.map((r) => [r.earnerId, r.amount])) });
  });
});
