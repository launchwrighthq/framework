// The twin routes of the Members page: one handler for the member on the partner host and for the
// operator on the operator console, each behind its own door.
import { AUDIT } from '@launchwrighthq/audit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, type PartnerRow } from '../../../../src/index.mts';
import { type Jar, PARTNER_HOST, type PartnersApp, partnersApp, TENANT, tokenOf } from '../../../support/app.mts';

let t: PartnersApp;
let owner: { userId: string; token: string };
let partner: PartnerRow;

beforeEach(async () => {
  t = await partnersApp();
  owner = await t.signUp('owner', { name: 'Mila Reyes' });
  partner = await t.partner(owner.userId);
});

afterEach(async () => {
  await t.close();
});

async function session(userId: string): Promise<Jar> {
  const link = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
  return (await t.enter(tokenOf(link.url))).jar;
}

const kind = (path: string, jar: Jar, json?: unknown, method?: string) =>
  t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}), ...(method !== undefined ? { method } : {}) });

async function operator(leaves: string[]): Promise<{ userId: string; token: string }> {
  const op = await t.signUp(`operator-${leaves.join('-')}`, { name: 'Anna Kowalska' });
  await t.grant(op.userId, leaves);
  return op;
}

describe('GET /v1/partner-console/members', () => {
  it('gives the member and the operator the same roster', async () => {
    const m = await t.signUp('member');
    await t.member(partner, m.userId, ['members.read']);
    const member = await (await kind('/members', await session(m.userId))).json();
    const op = await t.call('/v1/console/partners/acme/members', { token: (await operator(['partners.read'])).token });
    expect(op.status).toBe(200);
    const body = await op.json();
    expect(body.rows).toEqual(member.rows);
    expect(member.held).toEqual(['members.read']);
    expect(body.held).toEqual(body.leaves);
  });

  it('answers 403 to a member without members.read', async () => {
    const m = await t.signUp('member');
    await t.member(partner, m.userId, ['links.read']);
    expect((await kind('/members', await session(m.userId))).status).toBe(403);
  });

  it('answers 401 to the next request of a removed member', async () => {
    const m = await t.signUp('member');
    const id = await t.member(partner, m.userId, ['members.read']);
    const jar = await session(m.userId);
    expect((await kind(`/members/${id}`, await session(owner.userId), undefined, 'DELETE')).status).toBe(200);
    expect((await kind('/members', jar)).status).toBe(401);
  });

  it('keeps a partner cookie out of the operator routes and an operator out of the partner routes', async () => {
    const jar = await session(owner.userId);
    expect((await t.call('/v1/console/partners/acme/members', { jar })).status).toBe(401);
    expect((await t.call('/v1/partner-console/members', { host: PARTNER_HOST, token: (await operator(['partners.read'])).token })).status).toBe(401);
  });

  it('answers 404 to a partner route on the app host', async () => {
    const jar = await session(owner.userId);
    expect((await t.call('/v1/partner-console/members', { jar })).status).toBe(404);
  });

  it('answers 404 to an operator route of an unknown slug', async () => {
    expect((await t.call('/v1/console/partners/nobody/members', { token: (await operator(['partners.read'])).token })).status).toBe(404);
  });
});

describe('POST /v1/partner-console/members', () => {
  it('refuses a member who grants a leaf that it does not hold', async () => {
    const [m, next] = [await t.signUp('member'), await t.signUp('next')];
    await t.member(partner, m.userId, ['members.read', 'members.write']);
    const res = await kind('/members', await session(m.userId), { account: next.userId, permissions: ['links.read'] });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'partners.leaf.not_grantable' } });
  });

  it('adds a member through the operator route with the operator as the audit actor', async () => {
    const next = await t.signUp('next');
    const op = await operator(['partners.write', 'partners.login_as']);
    const res = await t.call('/v1/console/partners/acme/members', { token: op.token, json: { account: next.userId, permissions: ['links.read', 'members.read'] } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ row: { userId: next.userId, permissions: ['links.read', 'members.read'] } });
    expect(body.loginUrl).toMatch(new RegExp(`^https://${PARTNER_HOST}/enter#t=`));
    const audit = (await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.member.add', limit: 5 })).rows[0];
    expect(audit?.actorId).toBe(op.userId);
  });

  it('refuses an operator that lacks partners.write or partners.login_as', async () => {
    const next = await t.signUp('next');
    for (const leaf of ['partners.write', 'partners.login_as']) {
      const res = await t.call('/v1/console/partners/acme/members', { token: (await operator([leaf])).token, json: { account: next.userId, permissions: ['links.read'] } });
      expect([leaf, res.status]).toEqual([leaf, 403]);
    }
  });

  it('misses the cached roster after a write', async () => {
    const jar = await session(owner.userId);
    expect((await (await kind('/members', jar)).json()).rows).toHaveLength(1);
    const next = await t.signUp('next');
    expect((await kind('/members', jar, { account: next.userId, permissions: ['members.read'] })).status).toBe(200);
    expect((await (await kind('/members', jar)).json()).rows).toHaveLength(2);
  });
});

describe('PUT /v1/partner-console/members/:id', () => {
  it('changes the leaves of a member', async () => {
    const m = await t.signUp('member');
    const id = await t.member(partner, m.userId, ['members.read']);
    const res = await kind(`/members/${id}`, await session(owner.userId), { permissions: ['members.read', 'links.read'] }, 'PUT');
    expect(await res.json()).toMatchObject({ id, permissions: ['links.read', 'members.read'] });
  });
});

describe('the operator routes of one member', () => {
  it('needs partners.login_as to change the leaves and not to remove', async () => {
    const m = await t.signUp('member');
    const id = await t.member(partner, m.userId, ['members.read']);
    const path = `/v1/console/partners/acme/members/${id}`;
    const { token } = await operator(['partners.write']);
    expect((await t.call(path, { token, method: 'PUT', json: { permissions: ['links.read'] } })).status).toBe(403);
    expect((await t.call(path, { token, method: 'DELETE' })).status).toBe(200);
  });
});
