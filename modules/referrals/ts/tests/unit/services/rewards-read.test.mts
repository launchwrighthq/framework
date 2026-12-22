import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REFERRAL_REWARDS, REWARD_FOLDER, REWARD_READER, shareOf } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { RATES, type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
let ids: string[];
beforeEach(async () => {
  t = await rewardsApp();
  ids = await insertChain(t.db, 3);
  const accrue = (sourceId: string, userId: string) =>
    t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId, sourceUserId: userId, bases: [{ kind: 'money', amount: 10_000 }] });
  await accrue('p1', ids[1] as string);
  await accrue('p2', ids[2] as string);
  await t.app.get(REWARD_FOLDER).fold();
});
afterEach(async () => {
  await t.close();
});

const L1 = shareOf(10_000, RATES[0] as number);
const L2 = shareOf(10_000, RATES[1] as number);

describe('RewardReader', () => {
  it('gives the balance of each kind with its display and claimable flag', async () => {
    expect(await t.app.get(REWARD_READER).balances(TENANT, ids[0] as string)).toEqual([
      { kind: 'money', unit: 'USD', scale: 0, earned: L1 + L2, claimed: 0, cancelled: 0, held: 0, toClaim: L1 + L2, display: '15.00 USD', claimable: false },
    ]);
  });

  it('gives the earnings of an earner from each person', async () => {
    const out = await t.app.get(REWARD_READER).bySource(TENANT, ids[0] as string);
    expect(Object.fromEntries(out)).toEqual({ [ids[1] as string]: { money: L1 }, [ids[2] as string]: { money: L2 } });
  });

  it('gives the earnings of an earner at each level', async () => {
    expect(Object.fromEntries(await t.app.get(REWARD_READER).byLevel(TENANT, ids[0] as string))).toEqual({ 1: { money: L1 }, 2: { money: L2 } });
  });

  it('lists every reward that an earner earned', async () => {
    const rows = await t.app.get(REWARD_READER).history(TENANT, ids[0] as string, { limit: 10 });
    expect(rows.map((r) => r.sourceId).sort()).toEqual(['p1', 'p2']);
  });
});
