// The API keys of a partner: the cap, the rotation by the creator, and the revocation when the
// creator loses the partner.
import { users } from '@launchwrighthq/auth';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { API_KEYS_MAX, PARTNER_API_KEYS } from '../../../src/api/index.mts';
import { PARTNER_MEMBERS, PARTNERS, type PartnerRow } from '../../../src/index.mts';
import { type ApiApp, apiApp, SYSTEM, TENANT } from '../../support/partner-api.mts';

let t: ApiApp;
let owner: string;
let partner: PartnerRow;
beforeEach(async () => {
  t = await apiApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
});
afterEach(async () => {
  await t.close();
});

const writer = (personId: string) => ({ actor: { userId: personId, tenantId: TENANT }, personId, any: false });

describe('PartnerApiKeyService', () => {
  it('keeps the SHA-256 of a key and finds the row by the key', async () => {
    const service = t.app.get(PARTNER_API_KEYS);
    const { key, row } = await service.create(partner, { name: 'Tracker', access: 'read' }, writer(owner));
    expect([row.prefix, row.hash === key, (await service.verify(key))?.id]).toEqual([key.slice(0, 12), false, row.id]);
  });

  it('refuses a key past the cap of live keys', async () => {
    for (let i = 0; i < API_KEYS_MAX; i += 1) await t.key(partner, owner);
    await expect(t.key(partner, owner)).rejects.toMatchObject({ status: 409, code: 'partners.api.key.cap' });
  });

  it('lets only the creator rotate a key, and the old key stops', async () => {
    const service = t.app.get(PARTNER_API_KEYS);
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['links.read']);
    const { key, row } = await service.create(partner, { name: 'Mine', access: 'read' }, writer(member));
    await expect(service.rotate(partner, row.id, writer(owner))).rejects.toMatchObject({ status: 403, code: 'partners.api.key.not_yours' });
    const rotated = await service.rotate(partner, row.id, writer(member));
    expect([await service.verify(key), (await service.verify(rotated.key))?.id]).toEqual([undefined, row.id]);
  });

  it.each(['blocked', 'erased', 'merged'])('answers 403 to the key of a person whose account is %s', async (status) => {
    const key = await t.key(partner, owner);
    await t.db.update(users).set({ status }).where(eq(users.id, owner));
    const res = await t.call('/v1/partner/links', { bearer: key });
    expect([res.status, (await res.json()).error.code]).toEqual([403, 'api.key.suspended']);
  });

  it('revokes the keys of a member when the member is removed', async () => {
    const member = (await t.signUp('member')).userId;
    const memberRow = await t.member(partner, member, ['links.read']);
    const memberKey = await t.key(partner, member);
    const ownerKey = await t.key(partner, owner);
    await t.app.get(PARTNER_MEMBERS).remove(partner, memberRow, { actor: { userId: owner, tenantId: TENANT }, held: new Set(['links.read']) });
    const service = t.app.get(PARTNER_API_KEYS);
    expect([await service.verify(memberKey), (await service.verify(ownerKey))?.createdBy]).toEqual([undefined, owner]);
    expect((await t.call('/v1/partner/links', { bearer: memberKey })).status).toBe(401);
  });

  it('revokes every key when the partner is removed and keeps them while it is off', async () => {
    const key = await t.key(partner, owner);
    await t.app.get(PARTNERS).setActive(TENANT, partner.id, { active: false }, SYSTEM);
    expect(await t.app.get(PARTNER_API_KEYS).verify(key)).toBeDefined();
    await t.app.get(PARTNERS).remove(TENANT, partner.id, SYSTEM);
    expect(await t.app.get(PARTNER_API_KEYS).verify(key)).toBeUndefined();
  });
});
