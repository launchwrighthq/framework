// The principal resolver of the partner console kind: it reads the partner and the member again on
// each call, so a refusal follows a change at once.
import { RBAC } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_LEAF_NAMES, PARTNER_LEAVES, PARTNER_MEMBERS, PARTNERS, type PartnerRow, partnerResolver } from '../../../src/index.mts';
import { type PartnersApp, partnersApp, SYSTEM, TENANT } from '../../support/app.mts';

let t: PartnersApp;
let owner: string;
let partner: PartnerRow;

beforeEach(async () => {
  t = await partnersApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
});

afterEach(async () => {
  await t.close();
});

const resolve = () => partnerResolver(() => ({ partners: t.app.get(PARTNERS), members: t.app.get(PARTNER_MEMBERS), leaves: t.app.get(PARTNER_LEAVES), rbac: t.app.get(RBAC) }));
const query = (userId: string, extra: { actorId?: string; loginAs?: boolean } = {}) => ({
  tenantId: TENANT,
  userId,
  principalId: partner.id,
  actorId: extra.actorId ?? null,
  loginAs: extra.loginAs ?? false,
});

describe('partnerResolver', () => {
  it('gives the owner every leaf', async () => {
    expect(await resolve()(query(owner))).toMatchObject({ id: partner.id, role: 'owner', leaves: [...PARTNER_LEAF_NAMES], operatorId: null });
  });

  it('gives a live member its stored leaves', async () => {
    const m = await t.signUp('member');
    await t.member(partner, m.userId, ['members.read']);
    expect(await resolve()(query(m.userId))).toMatchObject({ role: 'member', leaves: ['members.read'] });
  });

  it('refuses a removed member', async () => {
    const m = await t.signUp('member');
    const id = await t.member(partner, m.userId, ['members.read']);
    await t.app.get(PARTNER_MEMBERS).remove(partner, id, { actor: SYSTEM, held: new Set() });
    expect(await resolve()(query(m.userId))).toBeNull();
  });

  it('refuses the owner of an inactive partner', async () => {
    await t.app.get(PARTNERS).setActive(TENANT, partner.id, { active: false }, SYSTEM);
    expect(await resolve()(query(owner))).toBeNull();
  });

  it('admits a Log in as operator only while it holds partners.login_as', async () => {
    const op = await t.signUp('operator');
    expect(await resolve()(query(owner, { actorId: op.userId, loginAs: true }))).toBeNull();
    await t.grant(op.userId, ['partners.login_as']);
    expect(await resolve()(query(owner, { actorId: op.userId, loginAs: true }))).toMatchObject({ role: 'owner', operatorId: op.userId, leaves: [...PARTNER_LEAF_NAMES] });
  });

  it('refuses a session that names no partner', async () => {
    expect(await resolve()({ ...query(owner), principalId: null })).toBeNull();
  });
});
