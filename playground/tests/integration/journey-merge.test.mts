// Three merges of two accounts of one person: a referred reader, an inviter and the owner of a
// partner. After each merge, the next payment earns for the account that an operator keeps.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { type Journey, type Person, startJourney } from '../support/journey.mts';

const [INVITER_BP] = (projectConfig.modules as unknown as { referrals: { network: { rates: number[] } } }).referrals.network.rates as [number];
const SHARE_BP = 2_000;
const TERMS = { model: 'share', shareBp: SHARE_BP, payoutDays: 7, currency: 'USD' };
const PRICE = 5_000;
const HOUR_IN_DAYS = 1 / 24;
const part = (minor: number, bp: number): number => (minor * bp) / 10_000;

let j: Journey;
let op: Person;
beforeAll(async () => {
  j = await startJourney();
  op = await j.operator('auth.merge', 'partners.read');
});
afterAll(async () => j?.app.shutdown());

/** Merges the account `from` into `into`, as an operator does on the user page. */
async function merge(from: Person, into: Person): Promise<void> {
  await j.later(HOUR_IN_DAYS);
  const { merge: row } = await j.ask('/v1/console/users/merge', op.browser, { json: { from: from.userId, into: into.userId, reason: 'One person with two accounts' } });
  if (row.state !== 'done') throw new Error(`the merge ended in state ${row.state}`);
  await j.later(HOUR_IN_DAYS);
}

const pending = async (session: Person): Promise<number> => (await j.partner('/settlements?range=all', session)).balance.pendingMinor;

describe('the next payment after a merge', () => {
  it('earns for the partner of a referred reader who merges into another account', async () => {
    const session = await j.openPartner(await j.signUp('merge-owner-1'), 'merge-reader', TERMS);
    const { url } = await j.partnerLink(session, 'Video');
    const referred = await j.signUp('merge-reader', await j.visit(url));
    await j.buy(referred, PRICE);
    const kept = await j.telegram(7101, 'Reader');

    await merge(referred, kept);
    expect(await pending(session)).toBe(part(PRICE, SHARE_BP));
    await j.buy(kept, PRICE);
    expect(await pending(session)).toBe(2 * part(PRICE, SHARE_BP));
    expect((await j.partner('/users?range=all', session)).rows.map((r: { userId: string }) => r.userId)).toEqual([kept.userId]);
  });

  it('rewards the kept account of an inviter, whose old invite link still brings friends', async () => {
    const inviter = await j.signUp('merge-inviter');
    const { share } = await j.ask('/v1/referrals/invite', inviter.browser);
    const friend = await j.signUp('merge-friend', await j.visit(share.web));
    await j.confirmFriends();
    const kept = await j.telegram(7102, 'Inviter');

    await merge(inviter, kept);
    await j.buy(friend, PRICE);
    const late = await j.signUp('merge-late-friend', await j.visit(share.web));
    await j.confirmFriends();
    await j.buy(late, PRICE);

    const { totals, history } = await j.ask('/v1/referrals/rewards', kept.browser);
    expect(totals.filter((t: { earned: number }) => t.earned > 0).map((t: { kind: string; earned: number }) => [t.kind, t.earned])).toEqual([['money', 2 * part(PRICE, INVITER_BP)]]);
    expect(history).toHaveLength(2);
    expect((await j.ask('/v1/referrals/invite', kept.browser)).joined).toBe(2);
  });

  it('earns for the partner whose owner merges, and the kept account opens its console', async () => {
    const owner = await j.signUp('merge-owner-2');
    const first = await j.openPartner(owner, 'merge-owned', TERMS);
    const { url } = await j.partnerLink(first, 'Newsletter');
    const reader = await j.signUp('merge-owned-reader', await j.visit(url));
    const kept = await j.telegram(7103, 'Owner');

    await merge(owner, kept);
    await j.buy(reader, PRICE);
    const session = await j.enterPartner(kept);
    expect((await j.partner('/me', session)).permissions).toContain('settlements.write');
    expect(await pending(session)).toBe(part(PRICE, SHARE_BP));
    // The merge moves the open session of the old account to the kept one.
    expect(await pending(first)).toBe(part(PRICE, SHARE_BP));
  });
});
