// The twin routes of the Overview: each part of `GET /overview` over the facts of one partner, the
// narrowing to a link and to all the links of a bot, the payments switch, and the same body to the
// member and the operator.
import { twinRoutes } from '@launchwrighthq/console';
import { buildHonoApp } from '@launchwrighthq/http';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountOverviewTwins } from '../../../src/http/overview.mts';
import { PARTNER_KIND, PARTNER_SIGN_IN, type PartnerRow } from '../../../src/index.mts';
import { botLinks, ledger, partnerBots, partners } from '../../../src/schema.mts';
import { PARTNER_FACTS } from '../../../src/services/registries-tokens.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { APP_HOST, type GrowthApp, growthApp, PARTNER_HOST, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let owner: { userId: string; token: string };
let partner: PartnerRow;
let call: (path: string, init?: { jar?: Jar; token?: string; host?: string }) => Promise<Response>;

beforeEach(async () => {
  t = await growthApp();
  owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
  const hono = buildHonoApp(t.app, [twinRoutes(t.app, { kind: PARTNER_KIND, module: 'partners' }, mountOverviewTwins)]);
  call = async (path, init = {}) => {
    const headers = new Headers(init.jar?.headers());
    if (init.token !== undefined) headers.set('authorization', `Session ${init.token}`);
    return hono.request(`https://${init.host ?? APP_HOST}${path}`, { headers });
  };
});
afterEach(async () => {
  await t.close();
});

async function session(userId: string): Promise<Jar> {
  const link = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
  return (await t.enter(tokenOf(link.url))).jar;
}

const part = async (section: string, query = '&range=all', jar?: Jar) => {
  const res = await call(`/v1/partner-console/overview?section=${section}${query}`, { host: PARTNER_HOST, jar: jar ?? (await session(owner.userId)) });
  expect(res.status).toBe(200);
  return res.json();
};

/** A partner bot in `state` that owns `linkIds`. */
async function bot(name: string, state: 'active' | 'deleted', linkIds: string[] = []): Promise<string> {
  const [row] = await t.db.insert(partnerBots).values({ tenantId: TENANT, partnerId: partner.id, state, name, suggestedUsername: `${name.replace(/\W/g, '_').toLowerCase()}_bot`, createdBy: owner.userId, linkId: linkIds[0] ?? null }).returning({ id: partnerBots.id });
  const id = row?.id as string;
  for (const linkId of linkIds) await t.db.insert(botLinks).values({ tenantId: TENANT, botId: id, linkId });
  return id;
}

/** One user who arrived through `link`, registered and paid 9.99 USD. */
async function payingUser(link: { id: string; token: string }, subject: string): Promise<string> {
  const userId = await t.join(subject, (await t.arrive(`/?ref=${link.token}&c=ad-${subject}`)).cookie);
  await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind: 'user.paid', subject: `pay-${subject}`, linkId: link.id, payload: { amountMinor: 999, currency: 'USD' } });
  return userId;
}

/** Each part that can hold a payment figure, as `jar` reads it. */
async function figureParts(jar: Jar): Promise<Record<string, unknown>> {
  const read = (section: string) => part(section, '&range=all', jar);
  const { funnels } = await read('funnels');
  return {
    tiles: (await read('tiles')).tiles,
    daily: (await read('daily')).daily,
    geo: (await read('geo')).geo,
    links: (await read('links')).links,
    payments: (await read('payments')).payments,
    steps: funnels.find((f: { name: string }) => f.name === 'link').steps.map((step: { label: string }) => step.label),
  };
}

/** `figureParts` without a payment figure, after one user of the one link `Spring` paid. */
const withoutPayments = () => ({
  tiles: { opens: 1, newUsers: 1, goalMet: 0 },
  daily: [{ day: new Date().toISOString().slice(0, 10), registered: 1, goalMet: 0 }],
  geo: [{ country: null, users: 1 }],
  links: [{ id: expect.any(String), code: 1, name: 'Spring', opens: 1, newUsers: 1 }],
  payments: undefined,
  steps: expect.not.arrayContaining(['Paid']),
});

describe('GET /v1/partner-console/overview', () => {
  it('counts the tiles of the range from the facts', async () => {
    const link = await t.link(partner, 'Spring');
    await payingUser(link, 'a');
    await t.join('b', (await t.arrive(`/?ref=${link.token}`)).cookie);
    const body = await part('tiles');
    expect(body.tiles).toEqual({ opens: 2, newUsers: 2, goalMet: 0, payingUsers: 1, payments: 1, revenueMinor: 999 });
    expect(body.prior).toBeUndefined();
  });

  it('gives the tiles of the prior period for a bounded range', async () => {
    const body = await part('tiles', '&range=7d');
    expect(body.prior).toEqual({ opens: 0, newUsers: 0, goalMet: 0, payingUsers: 0, payments: 0, revenueMinor: 0 });
  });

  it('counts the facts inside a custom range and gives its prior period', async () => {
    await payingUser(await t.link(partner, 'Spring'), 'a');
    const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const over = (from: number, to: number) => part('tiles', `&${new URLSearchParams({ range: `${new Date(from).toISOString()}/${new Date(to).toISOString()}` })}`);
    const day = 86_400_000;
    const now = await over(today, today + day);
    const before = await over(today - 7 * day, today);
    expect([now.tiles.newUsers, before.tiles.newUsers]).toEqual([1, 0]);
    expect(now.prior.newUsers).toBe(0);
  });

  it('gives one row per day for the users, the sign-ups and the payments', async () => {
    const link = await t.link(partner, 'Spring');
    await payingUser(link, 'a');
    const today = new Date().toISOString().slice(0, 10);
    expect((await part('active')).active).toEqual([{ day: today, active: 1, new: 1, returning: 0 }]);
    expect((await part('daily')).daily).toEqual([{ day: today, registered: 1, goalMet: 0, paidFirst: 0 }]);
  });

  it('gives the figures of each link, the most new users first', async () => {
    await t.link(partner, 'Quiet');
    const busy = await t.link(partner, 'Busy');
    await payingUser(busy, 'a');
    const body = await part('links');
    expect(body.links.map((l: { name: string; newUsers: number; paying: number; revenueMinor: number }) => [l.name, l.newUsers, l.paying, l.revenueMinor])).toEqual([
      ['Busy', 1, 1, 999],
      ['Quiet', 0, 0, 0],
    ]);
  });

  it('gives the link funnel, the landing funnel and the product funnel', async () => {
    const link = await t.link(partner, 'Spring');
    await payingUser(link, 'a');
    const body = await part('funnels');
    expect(body.funnels.map((f: { name: string }) => f.name)).toEqual(['link', 'landing', 'listening']);
    expect(body.funnels[0].steps.slice(0, 2)).toEqual([
      { key: 'opened', label: 'Opened', people: 1 },
      { key: 'registered', label: 'Registered', people: 1 },
    ]);
  });

  it('narrows a part to one link', async () => {
    const a = await t.link(partner, 'A');
    const b = await t.link(partner, 'B');
    await payingUser(a, 'a');
    await payingUser(b, 'b');
    expect((await part('tiles', `&range=all&link=${a.id}`)).tiles.newUsers).toBe(1);
  });

  it('answers 404 to a bot filter that names no bot of the partner', async () => {
    const link = await t.link(partner, 'Spring');
    const res = await call(`/v1/partner-console/overview?section=tiles&bot=${link.id}`, { host: PARTNER_HOST, jar: await session(owner.userId) });
    expect([res.status, (await res.json()).error.code]).toEqual([404, 'partners.bot.unknown']);
  });

  it('lists the bots of the partner as the bot filter, without the deleted ones', async () => {
    const live = await bot('Night bot', 'active');
    await bot('Old bot', 'deleted');
    const res = await call('/v1/partner-console/overview/bots', { host: PARTNER_HOST, jar: await session(owner.userId) });
    expect((await res.json()).rows).toEqual([{ id: live, name: 'Night bot', username: null }]);
  });

  it('narrows every part to all the links of the picked bot', async () => {
    const one = await t.link(partner, 'Bot start');
    const two = await t.link(partner, 'Bot post');
    const other = await t.link(partner, 'Web');
    const picked = await bot('Night bot', 'active', [one.id, two.id]);
    await payingUser(one, 'a');
    await payingUser(two, 'b');
    await payingUser(other, 'c');
    const query = `&range=all&bot=${picked}`;
    expect((await part('tiles', query)).tiles).toEqual({ opens: 2, newUsers: 2, goalMet: 0, payingUsers: 2, payments: 2, revenueMinor: 1998 });
    expect((await part('links', query)).links.map((l: { name: string }) => l.name).sort()).toEqual(['Bot post', 'Bot start']);
    expect((await part('geo', query)).geo.reduce((n: number, g: { users: number }) => n + g.users, 0)).toBe(2);
  });

  it('leaves every payment figure out while the payments switch of the partner is off', async () => {
    const link = await t.link(partner, 'Spring');
    await payingUser(link, 'a');
    await t.db.update(partners).set({ paymentsVisible: false }).where(eq(partners.id, partner.id));
    expect(await figureParts(await session(owner.userId))).toEqual(withoutPayments());
  });

  it('leaves every payment figure out for a member without payments.read', async () => {
    const link = await t.link(partner, 'Spring');
    await payingUser(link, 'a');
    const m = await t.signUp('viewer');
    await t.member(partner, m.userId, ['overview.read']);
    const seen = await figureParts(await session(m.userId));
    expect(seen).toEqual(withoutPayments());
    expect(seen.steps).toEqual(expect.arrayContaining(['Opened', 'Registered']));
  });

  it('keeps the earned figures of the payments part from a member without settlements.read', async () => {
    await payingUser(await t.link(partner, 'Spring'), 'a');
    const m = await t.signUp('viewer');
    await t.member(partner, m.userId, ['overview.read', 'payments.read']);
    const body = await part('payments', '&range=all', await session(m.userId));
    expect(body.payments).toEqual({ days: [{ day: new Date().toISOString().slice(0, 10), payments: 1, revenueMinor: 999 }] });
  });

  it('answers without the figures at once when the payments switch goes off', async () => {
    const jar = await session(owner.userId);
    expect((await part('tiles', '&range=all', jar)).tiles.revenueMinor).toBe(0);
    await t.db.update(partners).set({ paymentsVisible: false }).where(eq(partners.id, partner.id));
    expect((await part('tiles', '&range=all', jar)).tiles).not.toHaveProperty('revenueMinor');
  });

  it('gives the payments and the earned lines per day with the switch on', async () => {
    const link = await t.link(partner, 'Spring');
    await payingUser(link, 'a');
    await t.db.insert(ledger).values({ tenantId: TENANT, partnerId: partner.id, kind: 'share', amountMinor: 250, currency: 'USD', paymentId: 'pay-a', earnedAt: new Date(), availableAt: new Date() });
    const body = await part('payments');
    expect(body.payments.days).toEqual([{ day: new Date().toISOString().slice(0, 10), payments: 1, revenueMinor: 999, earnedMinor: 250 }]);
  });

  it('gives an operator the same part through the operator route', async () => {
    const link = await t.link(partner, 'Spring');
    await payingUser(link, 'a');
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.read']);
    const member = await part('geo');
    const res = await call(`/v1/console/partners/${partner.slug}/overview?section=geo&range=all`, { token: op.token });
    expect(await res.json()).toEqual(member);
  });
});
