import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { links, REFERRAL_LINKS } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
beforeEach(async () => {
  t = await testApp({ referrals: { link: { prefix: 'inv_' } } });
});
afterEach(async () => {
  await t.close();
});

describe('LinkService', () => {
  it('gives one permanent link per user on each call', async () => {
    const service = t.app.get(REFERRAL_LINKS);
    const owner = randomUUID();
    const first = await service.getOrCreate(TENANT, owner);
    const again = await service.getOrCreate(TENANT, owner);
    expect(again).toEqual(first);
    expect(first).toMatchObject({ ownerId: owner, kind: 'user', partnerLinkId: null });
    expect(first.token).toMatch(/^inv_[0-9A-Za-z]{10}$/);
    expect(await t.db.select().from(links)).toHaveLength(1);
  });

  it('reads no link of a user who has none and writes nothing', async () => {
    expect(await t.app.get(REFERRAL_LINKS).existing(TENANT, randomUUID())).toBeUndefined();
    expect(await t.db.select().from(links)).toEqual([]);
  });

  it('makes a partner link beside the user link of the same owner', async () => {
    const service = t.app.get(REFERRAL_LINKS);
    const owner = randomUUID();
    const partnerLinkId = randomUUID();
    const own = await service.getOrCreate(TENANT, owner);
    const partner = await service.createPartnerLink(TENANT, { ownerId: owner, partnerLinkId });
    expect(partner).toMatchObject({ ownerId: owner, kind: 'partner', partnerLinkId });
    expect(partner.token).not.toBe(own.token);
    expect(await service.existing(TENANT, owner)).toEqual(own);
    expect(await service.resolve(TENANT, partner.token)).toEqual(partner);
  });

  it('deletes the partner link of a partner link id and keeps the user link', async () => {
    const service = t.app.get(REFERRAL_LINKS);
    const owner = randomUUID();
    const partnerLinkId = randomUUID();
    const own = await service.getOrCreate(TENANT, owner);
    const partner = await service.createPartnerLink(TENANT, { ownerId: owner, partnerLinkId });
    expect(await service.removePartnerLink(TENANT, partnerLinkId)).toBe(1);
    expect([await service.resolve(TENANT, partner.token), await service.resolve(TENANT, own.token)]).toEqual([undefined, own]);
  });
});
