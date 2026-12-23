// A goal on payments tells who paid, so a partner with the payments switch off sees none of it: no
// goal, no fact, no figure. A goal with a price stays visible to a member who reads the settlements.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_MEMBERS, PARTNER_SIGN_IN, type PartnerRow } from '../../../src/index.mts';
import { PARTNER_TERMS } from '../../../src/services/payouts-setup.mts';
import { PARTNER_FACTS, PARTNER_GOALS } from '../../../src/services/registries-tokens.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { type GrowthApp, growthApp, PARTNER_HOST, SYSTEM, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
let owner: Jar;
let friend: string;
let linkId: string;

const enter = async (userId: string): Promise<Jar> => (await t.enter(tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId)).url))).jar;

beforeEach(async () => {
  t = await growthApp();
  const { userId } = await t.signUp('owner');
  partner = await t.partner(userId);
  owner = await enter(userId);
  const link = await t.link(partner);
  linkId = link.id;
  friend = await t.join('friend', (await t.arrive(`/?ref=${link.token}`)).cookie);
  const goals = t.app.get(PARTNER_GOALS);
  await goals.create(partner, { name: 'First payment', condition: { kind: 'paid' } }, SYSTEM);
  await goals.create(partner, { name: 'Mail', condition: { kind: 'email_added' } }, SYSTEM);
  for (const kind of ['goal.1', 'goal.2']) await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId: friend, kind, linkId });
});
afterEach(async () => {
  await t.close();
});

const read = async (path: string, jar = owner) => (await t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar })).json();
const send = async (path: string, json: unknown, method: string) => {
  const res = await t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar: owner, json, method });
  return [res.status, (await res.json()).error?.code];
};
const numbers = async (jar = owner) => (await read('/goals', jar)).rows.map((r: { number: number }) => r.number);

describe('a goal on payments with the payments switch off', () => {
  it('leaves the goals, the events, the users and the overview', async () => {
    expect(await numbers()).toEqual([2]);
    const events = await read('/events?range=all');
    expect(events.rows.map((r: { kind: string }) => r.kind)).not.toContain('goal.1');
    expect(events.rows.map((r: { kind: string }) => r.kind)).toContain('goal.2');
    for (const path of ['/overview?range=all', '/users?range=all', `/users/${friend}`, '/events/kinds', '/links?range=all']) {
      const body = JSON.stringify(await read(path));
      expect([path, body.includes('goal.1'), body.includes('First payment')]).toEqual([path, false, false]);
    }
  });

  it('cannot be added, and no other goal takes a payment condition', async () => {
    expect(await send('/goals', { name: 'Buyers', condition: { kind: 'paid_amount', params: { minor: 1, currency: 'USD' } } }, 'POST')).toEqual([403, 'partners.goal.payments']);
    expect(await send('/goals/2', { condition: { kind: 'paid' } }, 'PATCH')).toEqual([403, 'partners.goal.payments']);
  });

  it('shows with a price to a member who reads the settlements, and to no other member', async () => {
    await t.app.get(PARTNER_TERMS).set(partner, { model: 'cpa', goalPrices: { '1': 600 } }, SYSTEM);
    expect((await numbers()).sort()).toEqual([1, 2]);
    const { userId } = await t.signUp('member');
    const leaves = ['goals.read', 'events.read'];
    await t.app.get(PARTNER_MEMBERS).add(partner, { account: userId, permissions: leaves }, { actor: { userId: partner.ownerId, tenantId: TENANT }, held: new Set(leaves) });
    expect(await numbers(await enter(userId))).toEqual([2]);
  });

  it('shows to an operator', async () => {
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.read']);
    const body = await (await t.call('/v1/console/partners/acme/goals', { token: op.token })).json();
    expect(body.rows.map((r: { number: number }) => r.number).sort()).toEqual([1, 2]);
  });
});
