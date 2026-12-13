// PartnerSignIn on PGlite with a fake clock: each link kind expires at its life and spends once,
// and Log in as opens an audited session that acts as the owner and ends after 1 h idle.
import { AUDIT } from '@launchwrighthq/audit';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOGIN_AS_IDLE_MS, PARTNER_LINK_KINDS, PARTNER_SIGN_IN, PARTNERS, type PartnerRow } from '../../../src/index.mts';
import { PARTNER_HOST, type PartnersApp, partnersApp, SYSTEM, TENANT, tokenOf } from '../../support/app.mts';

let clock: FakeClock;
let t: PartnersApp;
let owner: string;
let partner: PartnerRow;

beforeEach(async () => {
  clock = fakeClock('2026-12-13T10:00:00Z');
  t = await partnersApp({ clock });
  owner = (await t.signUp('owner', { name: 'Mila Reyes' })).userId;
  partner = await t.partner(owner);
});

afterEach(async () => {
  await t.close();
});

const signIn = () => t.app.get(PARTNER_SIGN_IN);
const operator = { userId: '0190f0f0-0000-7000-8000-0000000000aa', tenantId: TENANT, via: 'session' as const };
const lifeOf = (kind: string): number => PARTNER_LINK_KINDS[kind]?.lifeMs ?? 0;

describe('PartnerSignIn link lives', () => {
  it.each([
    ['partner_login', () => signIn().forUser(TENANT, owner)],
    ['partner_welcome', () => signIn().welcome(partner, operator.userId)],
    ['partner_operator_link', () => signIn().operatorLink(partner, operator)],
  ])('refuses a %s link one second after its life', async (kind, mint) => {
    const link = await mint();
    await clock.advance(lifeOf(kind) + 1_000);
    expect((await t.enter(tokenOf(link.url))).res.status).toBe(410);
  });

  it.each([
    ['partner_login', () => signIn().forUser(TENANT, owner)],
    ['partner_operator_link', () => signIn().operatorLink(partner, operator)],
  ])('spends a %s link once within its life', async (kind, mint) => {
    const link = await mint();
    await clock.advance(lifeOf(kind) - 1_000);
    expect((await t.enter(tokenOf(link.url))).res.status).toBe(200);
    expect((await t.enter(tokenOf(link.url))).res.status).toBe(410);
  });

  it('refuses a user of no partner with 404', async () => {
    const stranger = await t.signUp('stranger');
    await expect(signIn().forUser(TENANT, stranger.userId)).rejects.toMatchObject({ status: 404, code: 'partners.partner.none' });
  });

  it('refuses an operator link of an inactive partner', async () => {
    await t.app.get(PARTNERS).setActive(TENANT, partner.id, { active: false }, SYSTEM);
    await expect(signIn().loginAs({ ...partner, status: 'inactive' }, operator)).rejects.toMatchObject({ status: 409, code: 'partners.partner.inactive' });
  });

  it('audits the operator sign-in link without its token', async () => {
    const link = await signIn().operatorLink(partner, operator);
    const rows = (await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.sign-in-link', limit: 10 })).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: operator.userId, entityId: partner.id, after: { link: 'partner_operator_link', userId: owner } });
    expect(JSON.stringify(rows[0])).not.toContain(tokenOf(link.url));
  });
});

describe('PartnerSignIn.loginAs', () => {
  async function loginAs() {
    const op = await t.signUp('operator', { name: 'Anna Kowalska' });
    await t.grant(op.userId, ['partners.login_as']);
    const link = await signIn().loginAs(partner, { userId: op.userId, tenantId: TENANT, via: 'session' });
    const { jar, res } = await t.enter(tokenOf(link.url));
    return { op, link, jar, res };
  }

  it('opens a session that acts as the owner with the operator in the banner', async () => {
    const { op, jar, res } = await loginAs();
    expect(res.status).toBe(200);
    const me = await (await t.call('/v1/partner-console/me', { host: PARTNER_HOST, jar })).json();
    expect(me).toMatchObject({ kind: 'partner', actor: { userId: owner, impersonatorId: op.userId }, loginAs: { org: partner.name, operator: 'Anna Kowalska' }, operator: { role: 'owner, Log in as' } });
  });

  it('writes the audit rows of the mint and of the start as the operator', async () => {
    const { op } = await loginAs();
    const audit = t.app.get(AUDIT);
    expect((await audit.query({ tenantId: TENANT, action: 'partners.login-as', limit: 5 })).rows[0]).toMatchObject({ actorId: op.userId, entityId: partner.id });
    expect((await audit.query({ tenantId: TENANT, action: 'auth.login-as.start', limit: 5 })).rows[0]).toMatchObject({ actorId: op.userId, entityId: owner });
  });

  it('refuses the link after 60 seconds', async () => {
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.login_as']);
    const link = await signIn().loginAs(partner, { userId: op.userId, tenantId: TENANT, via: 'session' });
    await clock.advance(lifeOf('partner_login_as') + 1_000);
    expect((await t.enter(tokenOf(link.url))).res.status).toBe(410);
  });

  it('ends the session after 1 h without a request', async () => {
    const { jar } = await loginAs();
    await clock.advance(LOGIN_AS_IDLE_MS + 1_000);
    expect((await t.call('/v1/partner-console/me', { host: PARTNER_HOST, jar })).status).toBe(401);
  });

  it('hides the session from the sessions list of the owner', async () => {
    const own = await signIn().forUser(TENANT, owner);
    const { jar: ownerJar } = await t.enter(tokenOf(own.url));
    await loginAs();
    const list = await (await t.call('/v1/partner-console/sessions', { host: PARTNER_HOST, jar: ownerJar })).json();
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ current: true });
  });
});
