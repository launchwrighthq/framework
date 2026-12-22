import { randomUUID } from 'node:crypto';
import { DEVICES, users } from '@launchwrighthq/auth';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { claims, MERGED_REASON, REFERRAL_NETWORK } from '../../../src/index.mts';
import { insertChain, insertClaim, insertLink } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
afterEach(async () => {
  await t.close();
});

const earners = (userId: string) => t.app.get(REFERRAL_NETWORK).earners(TENANT, userId);

describe('NetworkService.earners', () => {
  it('gives the confirmed ancestors nearest first, up to the depth', async () => {
    t = await rewardsApp();
    const ids = await insertChain(t.db, 7);
    expect(await earners(ids[6] as string)).toEqual([5, 4, 3, 2, 1].map((i, n) => ({ userId: ids[i], depth: n + 1 })));
  });

  it('skips a partner and keeps the level of the ancestors above it', async () => {
    t = await rewardsApp();
    const ids = await insertChain(t.db, 4);
    await insertLink(t.db, { ownerId: ids[2] as string, kind: 'partner', partnerLinkId: randomUUID() });
    expect(await earners(ids[3] as string)).toEqual([
      { userId: ids[1], depth: 2 },
      { userId: ids[0], depth: 3 },
    ]);
  });

  it('keeps a partner as an earner when partnersEarn is on', async () => {
    t = await rewardsApp({ referrals: { network: { depth: 2, rates: [1000, 500], partnersEarn: true } } });
    const ids = await insertChain(t.db, 2);
    await insertLink(t.db, { ownerId: ids[0] as string, kind: 'partner', partnerLinkId: randomUUID() });
    expect(await earners(ids[1] as string)).toEqual([{ userId: ids[0], depth: 1 }]);
  });

  it('skips an inviter that shares an IP with the payer', async () => {
    t = await rewardsApp();
    const inviter = await t.signUp('inviter');
    const payer = await t.signUp('payer');
    await insertClaim(t.db, { inviterId: inviter, inviteeId: payer, state: 'confirmed' });
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: inviter }, { deviceKey: 'inviter-device-1' }, { ip: '198.51.100.7' });
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: payer }, { deviceKey: 'payer-device-1' }, { ip: '198.51.100.7' });
    expect(await earners(payer)).toEqual([]);
  });

  it('keeps an inviter on an IP that more accounts use than signals.linkedIpMaxAccounts', async () => {
    t = await rewardsApp({ referrals: { signals: { linkedIpMaxAccounts: 2 } } });
    const [inviter, payer, third] = [await t.signUp('inviter'), await t.signUp('payer'), await t.signUp('third')];
    await insertClaim(t.db, { inviterId: inviter, inviteeId: payer, state: 'confirmed' });
    const seen = (userId: string) => t.app.get(DEVICES).seen({ tenantId: TENANT, userId }, { deviceKey: `device-of-${userId}` }, { ip: '198.51.100.7' });
    await seen(inviter);
    await seen(payer);
    expect(await earners(payer)).toEqual([]);
    await seen(third);
    expect(await earners(payer)).toEqual([{ userId: inviter, depth: 1 }]);
  });

  it('skips an inviter that a merge made a tombstone', async () => {
    t = await rewardsApp();
    const inviter = await t.signUp('inviter');
    const payer = await t.signUp('payer');
    await insertClaim(t.db, { inviterId: inviter, inviteeId: payer, state: 'confirmed' });
    await t.db.update(users).set({ status: 'merged' }).where(eq(users.id, inviter));
    expect(await earners(payer)).toEqual([]);
  });
});

describe('NetworkService.downline', () => {
  it('lists the people below by level and flags those under a pending claim', async () => {
    t = await rewardsApp();
    const ids = await insertChain(t.db, 4);
    await t.db.update(claims).set({ state: 'pending' }).where(eq(claims.inviteeId, ids[2] as string));
    const people = await t.app.get(REFERRAL_NETWORK).downline(TENANT, ids[0] as string, { limit: 10 });
    expect(people.map((p) => ({ userId: p.userId, depth: p.depth, pending: p.pending }))).toEqual([
      { userId: ids[1], depth: 1, pending: false },
      { userId: ids[2], depth: 2, pending: true },
      { userId: ids[3], depth: 3, pending: true },
    ]);
  });

  it('names the claim of the inviter of each person, and null at level 1', async () => {
    t = await rewardsApp();
    const root = randomUUID();
    const a = await insertClaim(t.db, { inviterId: root, state: 'confirmed' });
    const b = await insertClaim(t.db, { inviterId: a.inviteeId, state: 'confirmed' });
    const people = await t.app.get(REFERRAL_NETWORK).downline(TENANT, root, { limit: 10 });
    expect(people.map((p) => [p.claimId, p.parentId])).toEqual([
      [a.id, null],
      [b.id, a.id],
    ]);
  });

  it.each(['held', 'rejected'])('shows a %s friend and the people below as pending, and hides a claim that a merge rejected', async (state) => {
    t = await rewardsApp();
    const root = randomUUID();
    const friend = await insertClaim(t.db, { inviterId: root, state });
    const below = await insertClaim(t.db, { inviterId: friend.inviteeId, state: 'confirmed' });
    await insertClaim(t.db, { inviterId: root, state: 'rejected', reason: MERGED_REASON });
    const network = t.app.get(REFERRAL_NETWORK);
    expect((await network.downline(TENANT, root, { limit: 10 })).map((p) => [p.claimId, p.pending])).toEqual([
      [friend.id, true],
      [below.id, true],
    ]);
    expect(await network.levels(TENANT, root)).toEqual([
      { depth: 1, count: 1, pending: 1 },
      { depth: 2, count: 1, pending: 1 },
    ]);
  });

  it('counts the people at each level', async () => {
    t = await rewardsApp();
    const ids = await insertChain(t.db, 3);
    await insertClaim(t.db, { inviterId: ids[0] as string, state: 'confirmed' });
    expect(await t.app.get(REFERRAL_NETWORK).levels(TENANT, ids[0] as string)).toEqual([
      { depth: 1, count: 2, pending: 0 },
      { depth: 2, count: 1, pending: 0 },
    ]);
  });
});
