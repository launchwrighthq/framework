// PartnerService on PGlite: create with the default switches, one person per partner, the live
// slug, the list, and the writes that end the console sessions of a partner.
import { AUDIT } from '@launchwrighthq/audit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, PARTNERS, type PartnerService } from '../../../src/index.mts';
import { PARTNER_HOST, type PartnersApp, partnersApp, SYSTEM, TENANT, tokenOf } from '../../support/app.mts';

let t: PartnersApp;
let service: PartnerService;

beforeEach(async () => {
  t = await partnersApp({ partners: { defaults: { switches: { broadcasts: true } } } });
  service = t.app.get(PARTNERS);
});

afterEach(async () => {
  await t.close();
});

/** A partner session of `userId`, signed in through a 5 min link. */
async function signedIn(userId: string) {
  const link = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
  const { jar, res } = await t.enter(tokenOf(link.url));
  expect(res.status).toBe(200);
  return jar;
}

const me = (jar: Awaited<ReturnType<typeof signedIn>>) => t.call('/v1/partner-console/me', { host: PARTNER_HOST, jar });

describe('PartnerService.create', () => {
  it('creates a partner with the switches of config and an audit row', async () => {
    const owner = await t.signUp('owner');
    const p = await t.partner(owner.userId);
    expect(p).toMatchObject({ slug: 'acme', status: 'active', ownerId: owner.userId, broadcastsEnabled: true, paymentsVisible: false });
    const audit = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.partner.create', limit: 10 });
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ actorId: SYSTEM.userId, entityId: p.id });
  });

  it('refuses a second live partner of one owner', async () => {
    const owner = await t.signUp('owner');
    await t.partner(owner.userId, 'one');
    await expect(t.partner(owner.userId, 'two')).rejects.toMatchObject({ status: 409, code: 'partners.owner.taken' });
  });

  it('refuses an owner who is a member of another partner', async () => {
    const [a, b] = [await t.signUp('a'), await t.signUp('b')];
    await t.member(await t.partner(a.userId), b.userId, ['members.read']);
    await expect(t.partner(b.userId, 'beta')).rejects.toMatchObject({ status: 409, code: 'partners.member.taken' });
  });

  it('refuses the slug of a live partner and frees it after a removal', async () => {
    const [a, b] = [await t.signUp('a'), await t.signUp('b')];
    const first = await t.partner(a.userId, 'shared');
    await expect(t.partner(b.userId, 'shared')).rejects.toMatchObject({ status: 409, code: 'partners.slug.taken' });
    await service.remove(TENANT, first.id, SYSTEM);
    await expect(t.partner(b.userId, 'shared')).resolves.toMatchObject({ slug: 'shared', ownerId: b.userId });
  });

  it('refuses a slug of the wrong form', async () => {
    const a = await t.signUp('a');
    await expect(t.partner(a.userId, 'Bad Slug')).rejects.toMatchObject({ status: 400, code: 'partners.slug.invalid' });
  });
});

describe('PartnerService.page', () => {
  it('lists live partners by default and finds one by the owner name', async () => {
    const [a, b] = [await t.signUp('a', { name: 'Mila Reyes' }), await t.signUp('b', { name: 'Dan Okafor' })];
    await t.partner(a.userId, 'mila');
    const off = await t.partner(b.userId, 'dan');
    await service.remove(TENANT, off.id, SYSTEM);
    expect((await service.page(TENANT, { page: 1, pageSize: 25 })).rows.map((r) => r.slug)).toEqual(['mila']);
    expect((await service.page(TENANT, { state: 'all', page: 1, pageSize: 25 })).total).toBe(2);
    const found = await service.page(TENANT, { state: 'all', q: 'okafor', page: 1, pageSize: 25 });
    expect(found.rows.map((r) => [r.slug, r.ownerName])).toEqual([['dan', 'Dan Okafor']]);
  });
});

describe('PartnerService writes that take access', () => {
  it('ends the sessions of the owner and the members when the partner turns off', async () => {
    const [owner, member] = [await t.signUp('owner'), await t.signUp('member')];
    const p = await t.partner(owner.userId);
    await t.member(p, member.userId, ['members.read']);
    const jars = [await signedIn(owner.userId), await signedIn(member.userId)];
    await service.setActive(TENANT, p.id, { active: false }, SYSTEM);
    for (const jar of jars) expect((await me(jar)).status).toBe(401);
    const audit = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.partner.deactivate', limit: 10 });
    expect(audit.rows).toHaveLength(1);
  });

  it('keeps a removed partner as history and ends its members', async () => {
    const [owner, member] = [await t.signUp('owner'), await t.signUp('member')];
    const p = await t.partner(owner.userId);
    await t.member(p, member.userId, ['members.read']);
    const jar = await signedIn(member.userId);
    const removed = await service.remove(TENANT, p.id, SYSTEM);
    expect(removed).toMatchObject({ status: 'removed' });
    expect(removed.removedAt).not.toBeNull();
    expect((await me(jar)).status).toBe(401);
    expect(await service.ofUser(TENANT, member.userId)).toBeNull();
    expect(await service.bySlug(TENANT, 'acme', { removed: true })).toMatchObject({ id: p.id });
  });

  it('hands a partner to its member and ends the old owner sessions', async () => {
    const [owner, member] = [await t.signUp('owner'), await t.signUp('member')];
    const p = await t.partner(owner.userId);
    await t.member(p, member.userId, ['members.read']);
    const jar = await signedIn(owner.userId);
    await service.setOwner(TENANT, p.id, member.userId, SYSTEM);
    expect((await me(jar)).status).toBe(401);
    expect(await service.ofUser(TENANT, member.userId)).toMatchObject({ role: 'owner' });
    expect(await service.ofUser(TENANT, owner.userId)).toBeNull();
  });

  it('renames a partner with an audit row of the old and new name', async () => {
    const owner = await t.signUp('owner');
    const p = await t.partner(owner.userId);
    await service.rename(TENANT, p.id, 'Acme Media', SYSTEM);
    const audit = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.partner.rename', limit: 10 });
    expect(audit.rows[0]).toMatchObject({ before: { name: 'Partner acme' }, after: { name: 'Acme Media' } });
  });
});
