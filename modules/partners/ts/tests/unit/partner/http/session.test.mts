// The routes that only a partner session has: `me`, the sessions of the signed-in person and the
// saved preferences.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, type PartnerRow } from '../../../../src/index.mts';
import { type Jar, PARTNER_HOST, type PartnersApp, partnersApp, TENANT, tokenOf } from '../../../support/app.mts';

let t: PartnersApp;
let owner: string;
let partner: PartnerRow;

beforeEach(async () => {
  t = await partnersApp({ partners: { defaults: { switches: { broadcasts: true } } } });
  owner = (await t.signUp('owner', { name: 'Mila Reyes', email: 'mila@example.com' })).userId;
  partner = await t.partner(owner);
});

afterEach(async () => {
  await t.close();
});

async function session(userId: string): Promise<Jar> {
  const link = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
  return (await t.enter(tokenOf(link.url))).jar;
}

const get = (path: string, jar: Jar) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar });
const post = (path: string, jar: Jar, json: unknown = {}) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, json });

describe('GET /v1/partner-console/me', () => {
  it('gives a member the leaves, the kind, the switches and the footer', async () => {
    const m = await t.signUp('member', { name: 'Dan Kim' });
    await t.member(partner, m.userId, ['members.write', 'members.read']);
    const me = await (await get('/me', await session(m.userId))).json();
    expect(me).toMatchObject({
      kind: 'partner',
      permissions: ['members.read', 'members.write'],
      features: ['broadcasts', 'campaigns'],
      operator: { name: 'Dan Kim', role: 'member' },
      actor: { userId: m.userId, impersonatorId: null },
    });
    expect(me.loginAs).toBeUndefined();
    expect(me.modules).toContain('partners');
  });
});

describe('the sessions of the signed-in person', () => {
  it('lists each partner session and marks this device', async () => {
    const [first, second] = [await session(owner), await session(owner)];
    const rows = (await (await get('/sessions', second)).json()).rows as Array<{ current: boolean }>;
    expect(rows.map((r) => r.current).sort()).toEqual([false, true]);
    expect((await get('/me', first)).status).toBe(200);
  });

  it('signs out one other session and refuses this device', async () => {
    const [first, second] = [await session(owner), await session(owner)];
    const rows = (await (await get('/sessions', second)).json()).rows as Array<{ id: string; current: boolean }>;
    const other = rows.find((r) => !r.current)?.id ?? '';
    const self = rows.find((r) => r.current)?.id ?? '';
    expect((await post(`/sessions/${self}/sign-out`, second)).status).toBe(409);
    expect((await post(`/sessions/${other}/sign-out`, second)).status).toBe(200);
    expect((await get('/me', first)).status).toBe(401);
    expect((await post(`/sessions/${other}/sign-out`, second)).status).toBe(404);
  });

  it('signs out every other session and keeps this device', async () => {
    const [a, b, keep] = [await session(owner), await session(owner), await session(owner)];
    expect(await (await post('/sessions/sign-out-others', keep)).json()).toEqual({ ended: 2 });
    expect((await get('/me', a)).status).toBe(401);
    expect((await get('/me', b)).status).toBe(401);
    expect((await get('/me', keep)).status).toBe(200);
  });
});

describe('the preferences of the signed-in person', () => {
  it('saves and reads a preference', async () => {
    const jar = await session(owner);
    const value = { language: 'en', timeFormat: '12h', timeZone: 'Europe/Lisbon' };
    expect((await t.call('/v1/partner-console/preferences/partners.general', { host: PARTNER_HOST, jar, method: 'PUT', json: { value } })).status).toBe(200);
    expect(await (await get('/preferences/partners.general', jar)).json()).toEqual({ key: 'partners.general', value });
  });
});
