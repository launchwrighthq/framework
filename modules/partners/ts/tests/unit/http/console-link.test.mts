// The app routes of `partners`: whether the user may open the partner console, and its link.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_HOST, type PartnersApp, partnersApp, tokenOf } from '../../support/app.mts';

let t: PartnersApp;

beforeEach(async () => {
  t = await partnersApp();
});

afterEach(async () => {
  await t.close();
});

describe('POST /v1/partners/console-link', () => {
  it('answers 404 to a user of no partner', async () => {
    const stranger = await t.signUp('stranger');
    const res = await t.call('/v1/partners/console-link', { token: stranger.token, json: {} });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'partners.partner.none' } });
  });

  it('gives a member a link that opens the partner console', async () => {
    const [owner, member] = [await t.signUp('owner'), await t.signUp('member')];
    await t.member(await t.partner(owner.userId), member.userId, ['members.read']);
    const res = await t.call('/v1/partners/console-link', { token: member.token, json: {} });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ slug: 'acme', role: 'member' });
    expect(body.url).toMatch(new RegExp(`^https://${PARTNER_HOST}/enter#t=`));
    const { jar, res: entered } = await t.enter(tokenOf(body.url));
    expect(entered.status).toBe(200);
    expect((await t.call('/v1/partner-console/me', { host: PARTNER_HOST, jar })).status).toBe(200);
  });
});

describe('GET /v1/partners/me', () => {
  it('says partnerConsole for an owner and not for a stranger', async () => {
    const [owner, stranger] = [await t.signUp('owner'), await t.signUp('stranger')];
    await t.partner(owner.userId);
    expect(await (await t.call('/v1/partners/me', { token: owner.token })).json()).toEqual({ partnerConsole: true, role: 'owner', slug: 'acme', name: 'Partner acme' });
    expect(await (await t.call('/v1/partners/me', { token: stranger.token })).json()).toEqual({ partnerConsole: false, role: null, slug: null, name: null });
  });
});
