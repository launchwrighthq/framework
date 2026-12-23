import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { describe, expect, it } from 'vitest';
import { parsePerson, parseRates, parseReferralsPage, parseTree } from '../../../src/client/index.mts';
import { PERSON_PHOTOS, rewards } from '../../../src/index.mts';
import { insertClaim } from '../../../src/testing/index.mts';
import { routesApp, routesDb, TENANT } from '../../support/routes.mts';

const { url } = await routesDb();

const NETWORK = { depth: 2, rates: [1000, 500], partnersEarn: false };

/** One live reward of `earnerId` from `sourceUserId`. */
async function insertReward(db: Db, earnerId: string, sourceUserId: string, o: { depth: number; amount: number; kind?: string; createdAt?: Date }): Promise<string> {
  const [row] = await db
    .insert(rewards)
    .values({
      tenantId: TENANT,
      earnerId,
      sourceUserId,
      depth: o.depth,
      sourceKind: 'payment',
      sourceId: randomUUID(),
      kind: o.kind ?? 'money',
      amount: o.amount,
      valueMinor: o.amount,
      currency: 'USD',
      baseAmount: o.amount * 10,
      ...(o.createdAt === undefined ? {} : { createdAt: o.createdAt }),
    })
    .returning({ id: rewards.id });
  return row?.id ?? '';
}

describe('GET /v1/referrals', () => {
  it('answers the people of one depth with their names and what the caller earned from each', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('root');
    const friend = await t.signUp('friend', { name: 'Friend' });
    const claim = await insertClaim(t.db, { inviterId: root.userId, inviteeId: friend.userId, state: 'confirmed' });
    const below = await insertClaim(t.db, { inviterId: friend.userId, state: 'pending' });
    await insertReward(t.db, root.userId, friend.userId, { depth: 1, amount: 70 });
    await insertReward(t.db, root.userId, below.inviteeId, { depth: 2, amount: 5 });
    const one = parseReferralsPage(await (await t.request('/v1/referrals?depth=1', { token: root.token })).json());
    const two = parseReferralsPage(await (await t.request('/v1/referrals?depth=2', { token: root.token })).json());
    expect([one, two]).toEqual([
      { depth: 1, people: [{ id: claim.id, parentId: null, depth: 1, pending: false, name: 'Friend', photoUrl: null, joinedAt: claim.claimedAt.toISOString(), earned: { money: 70 }, valueMinor: 70 }], total: 1, currency: 'USD', cursor: null },
      { depth: 2, people: [{ id: below.id, parentId: claim.id, depth: 2, pending: true, name: null, photoUrl: null, joinedAt: below.claimedAt.toISOString(), earned: { money: 5 }, valueMinor: 5 }], total: 1, currency: 'USD', cursor: null },
    ]);
  });

  it('answers the people of every level for depth=all, level 1 first', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('all-levels');
    const a = await insertClaim(t.db, { inviterId: root.userId, state: 'confirmed' });
    const b = await insertClaim(t.db, { inviterId: a.inviteeId, state: 'confirmed' });
    const page = parseReferralsPage(await (await t.request('/v1/referrals?depth=all', { token: root.token })).json());
    expect([page.depth, page.total, page.people.map((p) => p.id)]).toEqual([null, 2, [a.id, b.id]]);
  });

  it('gives the photo that the product bound for a person', async () => {
    const photoOf = (userId: string) => `https://cdn.example.com/${userId}.jpg`;
    const t = await routesApp(url, { register: (app) => app.instance(PERSON_PHOTOS, { urls: async (_tenantId, userIds) => new Map(userIds.map((id) => [id, photoOf(id)])) }) });
    const root = await t.signUp('photos');
    const friend = await insertClaim(t.db, { inviterId: root.userId, state: 'confirmed' });
    const page = parseReferralsPage(await (await t.request('/v1/referrals', { token: root.token })).json());
    expect(page.people.map((p) => [p.id, p.photoUrl])).toEqual([[friend.id, photoOf(friend.inviteeId)]]);
  });

  it('pages 25 people in pages of 20 without a gap or a repeat', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('pager');
    const made = new Set<string>();
    for (let i = 0; i < 25; i += 1) made.add((await insertClaim(t.db, { inviterId: root.userId, state: 'confirmed' })).id);
    const first = parseReferralsPage(await (await t.request('/v1/referrals', { token: root.token })).json());
    const second = parseReferralsPage(await (await t.request(`/v1/referrals?cursor=${first.cursor ?? ''}`, { token: root.token })).json());
    const seen = [...first.people, ...second.people].map((p) => p.id);
    expect([first.people.length, second.cursor, first.total, new Set(seen)]).toEqual([20, null, 25, made]);
  });

  it('refuses a depth beyond the network depth with 400', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('deep');
    const res = await t.request(`/v1/referrals?depth=${NETWORK.depth + 1}`, { token: root.token });
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([400, 'referrals.input.invalid']);
  });

  it('refuses a cursor that no page gave with 400', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('cursor');
    const res = await t.request('/v1/referrals?cursor=not-a-cursor', { token: root.token });
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([400, 'referrals.cursor.invalid']);
  });
});

describe('GET /v1/referrals/tree', () => {
  it('answers every level with its rate, people, pending people and earnings', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('tree');
    const a = await insertClaim(t.db, { inviterId: root.userId, state: 'confirmed' });
    await insertClaim(t.db, { inviterId: root.userId, state: 'pending' });
    await insertClaim(t.db, { inviterId: a.inviteeId, state: 'confirmed' });
    await insertReward(t.db, root.userId, a.inviteeId, { depth: 1, amount: 40 });
    const tree = parseTree(await (await t.request('/v1/referrals/tree', { token: root.token })).json());
    expect(tree).toEqual({
      levels: [
        { depth: 1, rate: NETWORK.rates[0], people: 2, pending: 1, earned: { money: 40 } },
        { depth: 2, rate: NETWORK.rates[1], people: 1, pending: 0, earned: {} },
      ],
    });
  });
});

describe('GET /v1/referrals/tree?people=1', () => {
  it('answers the people in columns, each parent before its people', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('columns');
    const friend = await t.signUp('columns-friend', { name: 'Friend' });
    const a = await insertClaim(t.db, { inviterId: root.userId, inviteeId: friend.userId, state: 'confirmed' });
    const b = await insertClaim(t.db, { inviterId: friend.userId, state: 'pending' });
    await insertReward(t.db, root.userId, friend.userId, { depth: 1, amount: 40 });
    const tree = parseTree(await (await t.request('/v1/referrals/tree?people=1', { token: root.token })).json());
    expect(tree.people).toEqual({ ids: [a.id, b.id], parent: [-1, 0], depth: [1, 2], pending: [false, true], name: ['Friend', null], valueMinor: [40, 0], currency: 'USD', truncated: false });
    expect(tree.levels.map((l) => l.people)).toEqual([1, 1]);
  });
});

describe('GET /v1/referrals/rates', () => {
  it('answers one rate per level to a guest', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const res = await t.request('/v1/referrals/rates');
    expect([res.status, parseRates(await res.json())]).toEqual([200, { rates: NETWORK.rates }]);
  });
});

describe('GET /v1/referrals/people/:id', () => {
  it('answers a person two levels down with the reward lines from that person', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('reader');
    const a = await insertClaim(t.db, { inviterId: root.userId, state: 'confirmed' });
    const b = await insertClaim(t.db, { inviterId: a.inviteeId, state: 'confirmed' });
    const line = await insertReward(t.db, root.userId, b.inviteeId, { depth: 2, amount: 9 });
    await insertReward(t.db, root.userId, a.inviteeId, { depth: 1, amount: 30 });
    const body = parsePerson(await (await t.request(`/v1/referrals/people/${b.id}`, { token: root.token })).json());
    expect([body.person.id, body.person.depth, body.person.earned, body.history.map((h) => [h.id, h.personId, h.amount]), body.cursor]).toEqual([b.id, 2, { money: 9 }, [[line, b.id, 9]], null]);
  });

  it('answers 404 for a person of another network', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const reader = await t.signUp('outsider');
    const stranger = await insertClaim(t.db, { state: 'confirmed' });
    expect((await t.request(`/v1/referrals/people/${stranger.id}`, { token: reader.token })).status).toBe(404);
  });

  it('answers 404 for a person below the network depth', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('shallow');
    const a = await insertClaim(t.db, { inviterId: root.userId, state: 'confirmed' });
    const b = await insertClaim(t.db, { inviterId: a.inviteeId, state: 'confirmed' });
    const c = await insertClaim(t.db, { inviterId: b.inviteeId, state: 'confirmed' });
    expect((await t.request(`/v1/referrals/people/${c.id}`, { token: root.token })).status).toBe(404);
  });

  it('answers a rejected friend and a person below as pending, with the parent', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('rejecter');
    const a = await insertClaim(t.db, { inviterId: root.userId, state: 'rejected' });
    const b = await insertClaim(t.db, { inviterId: a.inviteeId, state: 'confirmed' });
    const read = async (id: string) => parsePerson(await (await t.request(`/v1/referrals/people/${id}`, { token: root.token })).json()).person;
    const people = [await read(a.id), await read(b.id)];
    expect(people.map((p) => [p.depth, p.pending, p.parentId])).toEqual([
      [1, true, null],
      [2, true, a.id],
    ]);
  });

  it('answers 404 for a rejected person below level 1', async () => {
    const t = await routesApp(url, { referrals: { network: NETWORK } });
    const root = await t.signUp('grand');
    const a = await insertClaim(t.db, { inviterId: root.userId, state: 'confirmed' });
    const b = await insertClaim(t.db, { inviterId: a.inviteeId, state: 'rejected' });
    expect((await t.request(`/v1/referrals/people/${b.id}`, { token: root.token })).status).toBe(404);
  });
});
