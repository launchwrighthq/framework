import { describe, expect, it } from 'vitest';
import { parseInvite, parseInviteCounters } from '../../../src/client/index.mts';
import { links } from '../../../src/index.mts';
import { insertClaim } from '../../../src/testing/index.mts';
import { ORIGIN, routesApp, routesDb } from '../../support/routes.mts';

const { url } = await routesDb();

describe('GET /v1/referrals/invite', () => {
  it('answers the permanent link with its web share URL, and counts a held friend as waiting', async () => {
    const t = await routesApp(url);
    const { userId, token } = await t.signUp('ada');
    await insertClaim(t.db, { inviterId: userId, state: 'confirmed' });
    await insertClaim(t.db, { inviterId: userId, state: 'pending' });
    await insertClaim(t.db, { inviterId: userId, state: 'held' });
    const res = await t.request('/v1/referrals/invite', { token });
    const body = parseInvite(await res.json());
    const [link] = await t.db.select().from(links);
    expect(body).toEqual({
      token: link?.token,
      share: { web: `${ORIGIN}/?ref=${link?.token}`, telegram: null, bot: null },
      offer: null,
      joined: 1,
      waiting: 2,
      opened: 0,
      shared: 0,
    });
  });

  it('answers the offer that the user took as an invitee', async () => {
    const t = await routesApp(url);
    const { userId, token } = await t.signUp('eve');
    const offer = { kind: 'bonus_hours', label: 'Bonus hours', fields: { hours: 48 } };
    await insertClaim(t.db, { inviteeId: userId, offer: { ...offer, linkId: 'l1' } });
    expect(parseInvite(await (await t.request('/v1/referrals/invite', { token })).json()).offer).toEqual(offer);
  });

  it('gives the same token on a second call', async () => {
    const t = await routesApp(url);
    const { token } = await t.signUp('bob');
    const first = parseInvite(await (await t.request('/v1/referrals/invite', { token })).json());
    const second = parseInvite(await (await t.request('/v1/referrals/invite', { token })).json());
    expect(second.token).toBe(first.token);
  });

  it('gives no web URL when the web capture adapter is off', async () => {
    const t = await routesApp(url, { referrals: { capture: { web: false, telegram: true, bot: true, landing: true } } });
    const { token } = await t.signUp('cy');
    expect(parseInvite(await (await t.request('/v1/referrals/invite', { token })).json()).share.web).toBeNull();
  });

  it('builds the Mini App and bot links of the configured bot', async () => {
    const share = { path: '/join', bot: 'play_bot', app: 'play' };
    const t = await routesApp(url, { referrals: { share } });
    const { token } = await t.signUp('fay');
    const body = parseInvite(await (await t.request('/v1/referrals/invite', { token })).json());
    expect(body.share).toEqual({
      web: `${ORIGIN}/join?ref=${body.token}`,
      telegram: `https://t.me/${share.bot}/${share.app}?startapp=${body.token}`,
      bot: `https://t.me/${share.bot}?start=${body.token}`,
    });
  });

  it('refuses a request without a session with 401', async () => {
    const t = await routesApp(url);
    expect((await t.request('/v1/referrals/invite')).status).toBe(401);
  });
});

describe('POST /v1/referrals/invite/opened and /shared', () => {
  it('counts each step of the user and answers both counters', async () => {
    const t = await routesApp(url);
    const { token } = await t.signUp('dee');
    await t.request('/v1/referrals/invite/opened', { method: 'POST', token, json: {} });
    await t.request('/v1/referrals/invite/opened', { method: 'POST', token, json: {} });
    const res = await t.request('/v1/referrals/invite/shared', { method: 'POST', token, json: {} });
    expect(parseInviteCounters(await res.json())).toEqual({ opened: 2, shared: 1 });
  });

  it('refuses the 101st step of one hour with 429 under the ratelimit module', async () => {
    // `referrals.invite` allows 100 steps an hour per user, opened and shared together.
    const t = await routesApp(url, { ratelimit: true });
    const { token } = await t.signUp('eve');
    const statuses: number[] = [];
    for (let i = 0; i < 101; i += 1) statuses.push((await t.request(`/v1/referrals/invite/${i % 2 === 0 ? 'opened' : 'shared'}`, { method: 'POST', token, json: {} })).status);
    expect([statuses.filter((s) => s === 200).length, statuses.at(-1)]).toEqual([100, 429]);
  });
});
