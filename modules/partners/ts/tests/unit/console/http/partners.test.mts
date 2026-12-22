// The operator endpoints of `partners` under `/v1/console`: the list, a new partner, the switch,
// the removal and the two sign-in doors, each behind its leaf and each audited.
import { AUDIT } from '@launchwrighthq/audit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_HOST, type PartnersApp, partnersApp, TENANT, tokenOf } from '../../../support/app.mts';

let t: PartnersApp;
let op: { userId: string; token: string };

beforeEach(async () => {
  t = await partnersApp();
  op = await t.signUp('operator', { name: 'Anna Kowalska' });
  await t.grant(op.userId, ['partners.read', 'partners.write', 'partners.login_as']);
});

afterEach(async () => {
  await t.close();
});

const audited = async (action: string) => (await t.app.get(AUDIT).query({ tenantId: TENANT, action, limit: 10 })).rows;

describe('POST /v1/console/partners', () => {
  it('creates a partner from an owner email and lists it', async () => {
    await t.signUp('owner', { name: 'Mila Reyes', email: 'mila@example.com' });
    const res = await t.call('/v1/console/partners', { token: op.token, json: { owner: 'mila@example.com', slug: 'mila', name: 'Mila Reads' } });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ slug: 'mila', name: 'Mila Reads', status: 'active', ownerName: 'Mila Reyes', members: 0, netMinor: 0 });
    const list = await (await t.call('/v1/console/partners?q=mila', { token: op.token })).json();
    expect(list.rows.map((r: { slug: string }) => r.slug)).toEqual(['mila']);
    expect((await audited('partners.partner.create'))[0]).toMatchObject({ actorId: op.userId });
  });

  it('answers 404 for an owner that the app never saw', async () => {
    const res = await t.call('/v1/console/partners', { token: op.token, json: { owner: 'nobody@example.com', slug: 'mila', name: 'Mila Reads' } });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'partners.account.unknown' } });
  });

  it('answers 403 to an operator without partners.write', async () => {
    const reader = await t.signUp('reader');
    await t.grant(reader.userId, ['partners.read']);
    const owner = await t.signUp('owner');
    const res = await t.call('/v1/console/partners', { token: reader.token, json: { owner: owner.userId, slug: 'mila', name: 'Mila Reads' } });
    expect(res.status).toBe(403);
  });
});

describe('the partner writes of an operator', () => {
  it('turns a partner off and on, and removes it', async () => {
    const owner = await t.signUp('owner');
    await t.partner(owner.userId);
    const off = await t.call('/v1/console/partners/acme/active', { token: op.token, json: { active: false } });
    expect(await off.json()).toMatchObject({ status: 'inactive' });
    expect((await audited('partners.partner.deactivate'))[0]).toMatchObject({ actorId: op.userId });
    expect(await (await t.call('/v1/console/partners/acme/active', { token: op.token, json: { active: true } })).json()).toMatchObject({ status: 'active' });
    expect(await (await t.call('/v1/console/partners/acme', { token: op.token, method: 'DELETE' })).json()).toMatchObject({ status: 'removed' });
    expect((await t.call('/v1/console/partners/acme', { token: op.token })).status).toBe(404);
  });

  it('gives the partner of a user for the user page', async () => {
    const owner = await t.signUp('owner');
    await t.partner(owner.userId);
    expect(await (await t.call(`/v1/console/partner-of/${owner.userId}`, { token: op.token })).json()).toMatchObject({ role: 'owner', partner: { slug: 'acme' } });
    expect(await (await t.call(`/v1/console/partner-of/${op.userId}`, { token: op.token })).json()).toEqual({ partner: null, role: null });
  });
});

describe('a new owner of a partner', () => {
  it('needs partners.login_as beside partners.write', async () => {
    const [owner, next] = [await t.signUp('owner'), await t.signUp('next')];
    await t.partner(owner.userId);
    const writer = await t.signUp('writer');
    await t.grant(writer.userId, ['partners.read', 'partners.write']);
    const change = (token: string) => t.call('/v1/console/partners/acme/owner', { token, method: 'PUT', json: { account: next.userId } });
    expect((await change(writer.token)).status).toBe(403);
    expect((await change(op.token)).status).toBe(200);
  });
});

describe('the sign-in doors of an operator', () => {
  it('mints a sign-in link for the owner that opens the partner console', async () => {
    const owner = await t.signUp('owner');
    await t.partner(owner.userId);
    const link = await (await t.call('/v1/console/partners/acme/sign-in-link', { token: op.token, json: {} })).json();
    const { jar, res } = await t.enter(tokenOf(link.url));
    expect(res.status).toBe(200);
    expect(await (await t.call('/v1/partner-console/me', { host: PARTNER_HOST, jar })).json()).toMatchObject({ actor: { userId: owner.userId, impersonatorId: null } });
    expect((await audited('partners.sign-in-link'))[0]).toMatchObject({ actorId: op.userId });
    expect((await audited('auth.console-link.spent'))[0]).toMatchObject({ actorId: op.userId, entityId: owner.userId });
  });

  it('mints a Log in as link that the operator enters as the owner', async () => {
    const owner = await t.signUp('owner');
    await t.partner(owner.userId);
    const link = await (await t.call('/v1/console/partners/acme/login-as', { token: op.token, json: {} })).json();
    const { jar } = await t.enter(tokenOf(link.url));
    const me = await (await t.call('/v1/partner-console/me', { host: PARTNER_HOST, jar })).json();
    expect(me).toMatchObject({ actor: { userId: owner.userId, impersonatorId: op.userId }, loginAs: { operator: 'Anna Kowalska' } });
  });

  it('answers 403 to an operator without partners.login_as', async () => {
    const reader = await t.signUp('reader');
    await t.grant(reader.userId, ['partners.read', 'partners.write']);
    const owner = await t.signUp('owner');
    await t.partner(owner.userId);
    expect((await t.call('/v1/console/partners/acme/login-as', { token: reader.token, json: {} })).status).toBe(403);
  });
});
