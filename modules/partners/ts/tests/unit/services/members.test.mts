// MemberService on PGlite: the roster, the granter rule, and a removal that ends the member's
// sessions, its live links and its other partner credentials through the access hooks.
import { AUDIT } from '@launchwrighthq/audit';
import { CONSOLE_LINKS } from '@launchwrighthq/auth';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AccessLoss, PARTNER_ACCESS_HOOKS, PARTNER_LEAF_NAMES, PARTNER_MEMBERS, PARTNER_SIGN_IN, type PartnerRow } from '../../../src/index.mts';
import { PARTNER_HOST, type PartnersApp, partnersApp, TENANT, tokenOf } from '../../support/app.mts';

let t: PartnersApp;
let owner: string;
let partner: PartnerRow;

beforeEach(async () => {
  t = await partnersApp();
  owner = (await t.signUp('owner', { name: 'Mila Reyes' })).userId;
  partner = await t.partner(owner);
});

afterEach(async () => {
  await t.close();
});

const members = () => t.app.get(PARTNER_MEMBERS);
const by = (userId: string, held: string[]) => ({ actor: { userId, tenantId: TENANT }, held: new Set(held) });

describe('MemberService.list', () => {
  it('lists the owner first with every leaf, then each member', async () => {
    const m = await t.signUp('member', { name: 'Dan Kim' });
    await t.member(partner, m.userId, ['members.write', 'members.read']);
    const rows = await members().list(partner);
    expect(rows.map((r) => [r.id === 'owner', r.name, r.permissions])).toEqual([
      [true, 'Mila Reyes', [...PARTNER_LEAF_NAMES]],
      [false, 'Dan Kim', ['members.read', 'members.write']],
    ]);
  });
});

describe('MemberService.add', () => {
  it('refuses a leaf that the granter does not hold', async () => {
    const m = await t.signUp('member');
    const add = members().add(partner, { account: m.userId, permissions: ['members.read', 'links.write'] }, by(owner, ['members.read', 'members.write']));
    await expect(add).rejects.toMatchObject({ status: 403, code: 'partners.leaf.not_grantable' });
    expect(await members().live(partner.id, m.userId)).toBeNull();
  });

  it('refuses an empty set and an unknown leaf', async () => {
    const m = await t.signUp('member');
    await expect(members().add(partner, { account: m.userId, permissions: [] }, by(owner, ['members.read']))).rejects.toMatchObject({ code: 'partners.member.empty' });
    await expect(members().add(partner, { account: m.userId, permissions: ['secret.read'] }, by(owner, ['members.read']))).rejects.toMatchObject({ code: 'partners.leaf.unknown' });
  });

  it('refuses the owner of a partner and a member of another one', async () => {
    const other = await t.signUp('other');
    const second = await t.partner(other.userId, 'second');
    await expect(members().add(second, { account: owner, permissions: ['members.read'] }, by(other.userId, ['members.read']))).rejects.toMatchObject({ code: 'partners.owner.taken' });
    const m = await t.signUp('member');
    await t.member(partner, m.userId, ['members.read']);
    await expect(members().add(second, { account: m.userId, permissions: ['members.read'] }, by(other.userId, ['members.read']))).rejects.toMatchObject({ code: 'partners.member.taken' });
  });

  it('finds the account by email and gives a 4 h sign-in link on the partner host', async () => {
    await t.signUp('member', { email: 'dan@example.com' });
    const out = await members().add(partner, { account: 'Dan@Example.com', permissions: ['members.read'] }, by(owner, ['members.read']));
    expect(out.link.url).toMatch(new RegExp(`^https://${PARTNER_HOST}/enter#t=`));
    expect(out.link.expiresAt.getTime() - out.row.addedAt.getTime()).toBeGreaterThanOrEqual(4 * 3_600_000 - 1_000);
    const audit = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.member.add', limit: 10 });
    expect(audit.rows[0]).toMatchObject({ actorId: owner, after: { permissions: ['members.read'] } });
  });
});

describe('MemberService.setPermissions', () => {
  it('adds only held leaves and may take away a leaf that the granter lacks', async () => {
    const m = await t.signUp('member');
    const id = await t.member(partner, m.userId, ['links.read', 'members.read']);
    await expect(members().setPermissions(partner, id, ['links.read', 'members.read', 'links.write'], by(owner, ['members.read', 'members.write']))).rejects.toMatchObject({
      code: 'partners.leaf.not_grantable',
    });
    const row = await members().setPermissions(partner, id, ['members.read'], by(owner, ['members.read', 'members.write']));
    expect(row.permissions).toEqual(['members.read']);
  });
});

describe('MemberService.remove', () => {
  it('ends the sessions and the live links of the member and runs the access hooks', async () => {
    const losses: AccessLoss[] = [];
    t.app.get(PARTNER_ACCESS_HOOKS).add(async (_tx, loss) => void losses.push(loss));
    const m = await t.signUp('member');
    const id = await t.member(partner, m.userId, ['members.read']);
    const link = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, m.userId);
    const spare = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, m.userId);
    const { jar } = await t.enter(tokenOf(link.url));
    expect((await t.call('/v1/partner-console/me', { host: PARTNER_HOST, jar })).status).toBe(200);
    await members().remove(partner, id, by(owner, ['members.write']));
    expect((await t.call('/v1/partner-console/me', { host: PARTNER_HOST, jar })).status).toBe(401);
    expect(await t.app.get(CONSOLE_LINKS).spend('partner', tokenOf(spare.url))).toBeNull();
    expect(losses).toEqual([expect.objectContaining({ partnerId: partner.id, userId: m.userId, reason: 'member-removed' })]);
    expect(await members().live(partner.id, m.userId)).toBeNull();
  });
});
