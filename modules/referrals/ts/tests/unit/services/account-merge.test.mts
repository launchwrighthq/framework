import { ACCOUNT_MERGER } from '@launchwrighthq/auth';
import { ACCOUNT_FOLD_HOOKS } from '@launchwrighthq/db';
import { asc, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claims, links, REFERRAL_CAPTURE, REFERRAL_CLAIMS, REFERRAL_LINKS, REFERRAL_NETWORK, REFERRAL_REWARDS, referralRejected, REWARD_FOLDER, rewards, rewardTotals } from '../../../src/index.mts';
import { insertClaim, insertLink } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
let closed: string;
let kept: string;
beforeEach(async () => {
  t = await rewardsApp();
  closed = await t.signUp('closed');
  kept = await t.signUp('kept');
});
afterEach(async () => {
  await t.close();
});

const EARLY = new Date('2026-12-01T10:00:00Z');
const LATE = new Date('2026-12-05T10:00:00Z');

const merge = () => t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: closed, into: kept, origin: 'console', actor: 'system' });
const pay = (userId: string, sourceId: string) =>
  t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId, sourceUserId: userId, bases: [{ kind: 'money', amount: 10_000 }] });
const invite = (inviterId: string, inviteeId: string, claimedAt = EARLY, state = 'confirmed') => insertClaim(t.db, { inviterId, inviteeId, claimedAt, state });
const claimRows = async () =>
  (await t.db.select().from(claims).orderBy(asc(claims.claimedAt), asc(claims.id))).map((c) => ({ id: c.id, inviterId: c.inviterId, inviteeId: c.inviteeId, state: c.state, reason: c.reason }));
const earnersOf = (rows: Array<{ earnerId: string; depth: number }>) => [...rows].sort((x, y) => x.depth - y.depth).map((r) => [r.earnerId, r.depth]);
const liveRewards = async () => (await t.db.select().from(rewards).where(isNull(rewards.cancelledAt))).map((r) => [r.earnerId, r.sourceId]).sort();

describe('the friends of a closed account', () => {
  it('belong to the kept account, which earns from their next payment', async () => {
    const friend = await t.signUp('friend');
    const claim = await invite(closed, friend);
    await merge();
    expect(await claimRows()).toEqual([{ id: claim.id, inviterId: kept, inviteeId: friend, state: 'confirmed', reason: null }]);
    expect(earnersOf(await pay(friend, 'p1'))).toEqual([[kept, 1]]);
  });

  it('keep their levels in a network of three levels', async () => {
    const [top, friend, grandchild] = [await t.signUp('top'), await t.signUp('friend'), await t.signUp('grandchild')];
    await invite(top, closed);
    await invite(closed, friend);
    await invite(friend, grandchild);
    await merge();
    expect(earnersOf(await pay(grandchild, 'p1'))).toEqual([
      [friend, 1],
      [kept, 2],
      [top, 3],
    ]);
    expect((await t.app.get(REFERRAL_NETWORK).downline(TENANT, kept, { limit: 10 })).map((m) => m.userId)).toEqual([friend, grandchild]);
  });
});

describe('the claim that brought a closed account', () => {
  it('moves to the kept account, and its inviter earns from the kept account', async () => {
    const inviter = await t.signUp('inviter');
    const claim = await invite(inviter, closed);
    await merge();
    expect(await claimRows()).toEqual([{ id: claim.id, inviterId: inviter, inviteeId: kept, state: 'confirmed', reason: null }]);
    expect(earnersOf(await pay(kept, 'p1'))).toEqual([[inviter, 1]]);
  });

  it('keeps the unclaimed rewards of the inviter, and names the kept account as their person', async () => {
    const inviter = await t.signUp('inviter');
    await invite(inviter, closed);
    await pay(closed, 'p1');
    await merge();
    expect((await t.db.select().from(rewards)).map((r) => [r.earnerId, r.sourceUserId, r.cancelledAt])).toEqual([[inviter, kept, null]]);
  });

  it('gives the inviter the reward of a late payment event that still names the closed account', async () => {
    const inviter = await t.signUp('inviter');
    await invite(inviter, closed);
    await merge();
    expect((await pay(closed, 'late')).map((r) => [r.earnerId, r.sourceUserId])).toEqual([[inviter, kept]]);
  });

  it.each([
    { first: 'closed', closedAt: EARLY, keptAt: LATE },
    { first: 'kept', closedAt: LATE, keptAt: EARLY },
  ])('stays when it is the earlier of two: here the $first account came first', async ({ first, closedAt, keptAt }) => {
    const closedClaim = await invite(await t.signUp('inviter-of-closed'), closed, closedAt);
    const keptClaim = await invite(await t.signUp('inviter-of-kept'), kept, keptAt);
    await pay(closed, 'by-closed');
    await pay(kept, 'by-kept');
    await merge();
    const [winner, loser] = first === 'closed' ? [closedClaim, keptClaim] : [keptClaim, closedClaim];
    const rows = await claimRows();
    expect(rows.find((r) => r.id === winner.id)).toMatchObject({ inviterId: winner.inviterId, inviteeId: kept, state: 'confirmed', reason: null });
    expect(rows.find((r) => r.id === loser.id)).toMatchObject({ inviterId: loser.inviterId, inviteeId: closed, state: 'rejected', reason: 'merged' });
    expect(await liveRewards()).toEqual([[winner.inviterId, `by-${first}`]]);
    expect(await t.events(referralRejected)).toEqual([expect.objectContaining({ claimId: loser.id, from: 'confirmed', reason: 'merged', actorId: 'system' })]);
  });

  it('gives way to a later live claim when an operator had rejected it', async () => {
    await invite(await t.signUp('bad'), closed, EARLY, 'rejected');
    const good = await t.signUp('good');
    const live = await invite(good, kept, LATE);
    await merge();
    expect((await claimRows()).find((r) => r.inviteeId === kept)).toMatchObject({ id: live.id, inviterId: good, state: 'confirmed' });
  });
});

describe('a claim between the two accounts', () => {
  it.each([
    { name: 'the closed account invited the kept one', closedInvites: true },
    { name: 'the kept account invited the closed one', closedInvites: false },
  ])('is rejected with the unclaimed rewards through it: $name', async ({ closedInvites }) => {
    const [inviterId, inviteeId] = closedInvites ? [closed, kept] : [kept, closed];
    await invite(inviterId, inviteeId);
    await pay(inviteeId, 'p1');
    await merge();
    expect(await claimRows()).toEqual([expect.objectContaining({ state: 'rejected', reason: 'merged' })]);
    expect(await liveRewards()).toEqual([]);
    expect(await pay(kept, 'p2')).toEqual([]);
  });

  it('gives its place to the claim that brought the closed account', async () => {
    const top = await t.signUp('top');
    await invite(top, closed, EARLY);
    await invite(closed, kept, LATE);
    await merge();
    expect(earnersOf(await pay(kept, 'p1'))).toEqual([[top, 1]]);
    expect((await claimRows()).map((r) => [r.inviterId, r.inviteeId, r.state])).toEqual([
      [top, kept, 'confirmed'],
      [kept, closed, 'rejected'],
    ]);
  });
});

describe('the invite link of a closed account', () => {
  it('still names the kept account, which shows its own link', async () => {
    const service = t.app.get(REFERRAL_LINKS);
    const [old, own] = [await service.getOrCreate(TENANT, closed), await service.getOrCreate(TENANT, kept)];
    await merge();
    expect([(await service.resolve(TENANT, old.token))?.ownerId, (await service.getOrCreate(TENANT, kept)).token]).toEqual([kept, own.token]);
    expect((await t.db.select().from(links).where(isNull(links.foldedAt))).map((l) => l.token)).toEqual([own.token]);
  });

  it('becomes the link that the kept account shows when that account had none', async () => {
    const service = t.app.get(REFERRAL_LINKS);
    const old = await service.getOrCreate(TENANT, closed);
    await merge();
    expect(await service.getOrCreate(TENANT, kept)).toMatchObject({ token: old.token, ownerId: kept, foldedAt: null });
    expect(await t.db.select().from(links)).toHaveLength(1);
  });

  it('credits the kept account with a sign-up through the old address', async () => {
    const service = t.app.get(REFERRAL_LINKS);
    const old = await service.getOrCreate(TENANT, closed);
    await service.getOrCreate(TENANT, kept);
    await merge();
    const visitor = await t.visitor();
    await t.app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url: `/?ref=${old.token}` });
    const friend = await t.signUp('new-friend', { cookie: visitor.cookie });
    expect(await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, friend)).toMatchObject({ inviterId: kept, state: 'pending' });
  });

  it('moves with the partner links that the closed account owned', async () => {
    const link = await insertLink(t.db, { ownerId: closed, kind: 'partner', partnerLinkId: '0193a5f4-7c1e-7b2a-9d3e-5f6a7b8c9d10' });
    await merge();
    expect(await t.app.get(REFERRAL_LINKS).resolve(TENANT, link.token)).toMatchObject({ ownerId: kept, foldedAt: null });
  });
});

describe('the rewards of the two accounts', () => {
  it('are cancelled for the closed account and stay for the kept one, in the folded totals too', async () => {
    const [friend, other] = [await t.signUp('friend'), await t.signUp('other')];
    await invite(closed, friend);
    await invite(kept, other);
    await pay(friend, 'p1');
    await pay(other, 'p2');
    await t.app.get(REWARD_FOLDER).fold();
    await merge();
    await t.app.get(REWARD_FOLDER).fold();
    const rows = await t.db.select().from(rewardTotals);
    expect(Object.fromEntries(rows.map((r) => [r.userId, [r.earned, r.cancelled]]))).toEqual({ [closed]: [1000, 1000], [kept]: [1000, 0] });
  });
});

describe('an inviter who came through one of the accounts', () => {
  // A brought B, and B brought C. When A and C are one person, B cannot be the inviter of that person.
  it.each([['closed'], ['kept']])('gives no circle when the %s account is the first of the three', async (first) => {
    const [a, c] = first === 'closed' ? [closed, kept] : [kept, closed];
    const between = await t.signUp('between');
    await invite(a, between, EARLY);
    const last = await invite(between, c, LATE);
    await pay(c, 'before');
    await merge();
    const rows = await claimRows();
    expect(rows.find((r) => r.id === last.id)).toMatchObject({ inviterId: between, state: 'rejected', reason: 'merged' });
    expect(rows.find((r) => r.id !== last.id)).toMatchObject({ inviterId: kept, inviteeId: between, state: 'confirmed' });
    expect(await liveRewards()).toEqual([]);
    expect(earnersOf(await pay(kept, 'after'))).toEqual([]);
    expect(earnersOf(await pay(between, 'friend'))).toEqual([[kept, 1]]);
  });

  it('keeps the later claim when only the earlier one closes a circle', async () => {
    const [between, other] = [await t.signUp('between'), await t.signUp('other')];
    await invite(closed, between, EARLY);
    await invite(between, kept, EARLY);
    const fine = await invite(other, closed, LATE);
    await merge();
    expect((await claimRows()).filter((r) => r.inviteeId === kept)).toEqual([{ id: fine.id, inviterId: other, inviteeId: kept, state: 'confirmed', reason: null }]);
  });
});

describe('the fold hook', () => {
  it('changes only the time of the merge on a second run', async () => {
    const friend = await t.signUp('friend');
    const survivor = await invite(await t.signUp('of-closed'), closed, EARLY);
    await invite(await t.signUp('of-kept'), kept, LATE);
    await invite(closed, friend);
    for (const user of [closed, kept]) await t.app.get(REFERRAL_LINKS).getOrCreate(TENANT, user);
    const { id: mergeId } = await merge();
    const state = async () => [(await t.db.select().from(claims).orderBy(asc(claims.id))).map(({ recoverFrom, ...c }) => ({ ...c, merged: recoverFrom !== null })), await t.db.select().from(links).orderBy(asc(links.id)), await t.events(referralRejected)];
    const before = await state();
    const hook = t.app.get(ACCOUNT_FOLD_HOOKS).list().find((h) => h.module === 'referrals');
    await t.db.transaction(async (tx) => hook?.fold({ tx, tenantId: TENANT, from: closed, into: kept, origin: 'console', now: new Date(), mergeId }));
    expect(await state()).toEqual(before);
    expect((await t.db.select().from(claims).where(eq(claims.inviteeId, kept))).map((c) => c.id)).toEqual([survivor.id]);
  });
});
