// The security routes: password reset and change, invites,
// `totp.requiredFor` per role, and the user's own activity.
import { AUDIT } from '@launchwrighthq/audit';
import { RBAC } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH, AUTH_SECOND_FACTORS, USERS } from '../../../src/index.mts';
import { FakeSecondFactor } from '../../../src/testing/index.mts';
import { Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
const SYSTEM = { userId: 'system', tenantId: TENANT, via: 'system' as const };

afterEach(async () => {
  await t.close();
});

async function signIn(email: string): Promise<Jar> {
  const jar = new Jar();
  await jar.post(t, '/auth/magic-link', { email });
  await jar.openLink(t, lastLinkToken(t));
  return jar;
}

function lastUrlToken(): string {
  const text = t.mail().last().message.text ?? '';
  return /token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? '';
}

async function codeOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

describe('password reset', () => {
  it('sets a new password from the link and ends every session of the user', async () => {
    t = await testApp();
    const browser = await signIn('ada@example.com');
    const userId = (await t.app.get(USERS).findByEmail(TENANT, 'ada@example.com'))?.id ?? '';
    await t.app.get(AUTH).setPassword(SYSTEM, userId, 'old-password-123');
    expect((await new Jar().post(t, '/auth/password/reset', { email: 'ada@example.com' })).status).toBe(202);
    const token = lastUrlToken();
    expect((await new Jar().post(t, '/auth/password/reset/confirm', { token, password: 'new-password-456' })).status).toBe(204);
    expect((await browser.get(t, '/auth/session')).status).toBe(401);
    const signedIn = await new Jar().post(t, '/auth/password', { email: 'ada@example.com', password: 'new-password-456' });
    expect(signedIn.status).toBe(200);
    expect(await codeOf(await new Jar().post(t, '/auth/password/reset/confirm', { token, password: 'other-password-789' }))).toBe('auth.reset.invalid');
  });

  it('keeps the link when another user holds the password identity of the email', async () => {
    t = await testApp();
    const users = t.app.get(USERS);
    // A merge leaves this state: the keeper took over the password identity, and the address is free again.
    const keeper = await users.create(TENANT, { email: 'ben@example.com' });
    await users.link(TENANT, keeper.id, { provider: 'password', subject: 'ada@example.com' }, 'hash-1');
    await users.link(TENANT, keeper.id, { provider: 'google', subject: 'g-1' });
    const ada = await users.create(TENANT, { email: 'ada@example.com' });
    expect((await new Jar().post(t, '/auth/password/reset', { email: 'ada@example.com' })).status).toBe(202);
    const token = lastUrlToken();
    const confirm = (): Promise<Response> => new Jar().post(t as TestApp, '/auth/password/reset/confirm', { token, password: 'new-password-456' });
    const refused = await confirm();
    expect([refused.status, await codeOf(refused)]).toEqual([409, 'auth.identity.taken']);
    await users.unlink(TENANT, keeper.id, 'password');
    expect((await confirm()).status).toBe(204);
    expect((await users.identitiesOf(TENANT, ada.id)).map((i) => i.provider)).toEqual(['password']);
  });

  it('answers 202 and sends nothing for an unknown email', async () => {
    t = await testApp();
    const before = t.mail().sent.length;
    expect((await new Jar().post(t, '/auth/password/reset', { email: 'nobody@example.com' })).status).toBe(202);
    expect(t.mail().sent).toHaveLength(before);
  });
});

describe('POST /auth/password/change', () => {
  it('sets the password and ends the other sessions as password-changed', async () => {
    t = await testApp();
    const here = await signIn('ada@example.com');
    const there = await signIn('ada@example.com');
    expect((await here.post(t, '/auth/password/change', { password: 'fresh-password-1' })).status).toBe(204);
    expect((await there.get(t, '/auth/session')).status).toBe(401);
    expect((await here.get(t, '/auth/session')).status).toBe(200);
    const { events } = (await (await here.get(t, '/auth/activity')).json()) as { events: Array<{ kind: string; detail: { reason?: string } }> };
    expect(events.filter((e) => e.kind === 'session.ended').map((e) => e.detail.reason)).toEqual(['password-changed']);
    expect(events.filter((e) => e.kind === 'password.changed')).toHaveLength(1);
  });
});

describe('invites', () => {
  it('gives the invited user the role of the invite once', async () => {
    t = await testApp();
    const rbac = t.app.get(RBAC);
    const role = await rbac.createRole(SYSTEM, { slug: 'editor', label: 'Editor' });
    await t.app.get(AUTH).invite(SYSTEM, { email: 'Ben@Example.com', roleId: role.id }, 'https://app.example.com', 'en');
    const token = lastUrlToken();
    expect(await (await new Jar().get(t, `/auth/invites/peek?token=${token}`)).json()).toMatchObject({ email: 'b***@example.com' });
    const other = await signIn('eve@example.com');
    expect(await codeOf(await other.post(t, '/auth/invites/accept', { token }))).toBe('auth.invite.email');
    const ben = await signIn('ben@example.com');
    expect(await (await ben.post(t, '/auth/invites/accept', { token })).json()).toEqual({ roleId: role.id });
    const benId = (await t.app.get(USERS).findByEmail(TENANT, 'ben@example.com'))?.id ?? '';
    expect((await rbac.rolesOf(benId, TENANT)).map((r) => r.slug)).toEqual(['editor']);
    expect(await codeOf(await ben.post(t, '/auth/invites/accept', { token }))).toBe('auth.invite.invalid');
  });

  /** A lead who may invite and holds `auth.revoke`, and an `editor` role with `auth.revoke`. */
  async function lead(): Promise<{ actor: { userId: string; tenantId: string; via: 'session' }; leadRole: string; editor: string }> {
    const rbac = t.app.get(RBAC);
    const userId = (await t.app.get(USERS).create(TENANT, { email: 'lead@example.com' })).id;
    const leadRole = (await rbac.createRole(SYSTEM, { slug: 'lead', label: 'Lead' })).id;
    await rbac.grant(SYSTEM, leadRole, ['auth.invite', 'auth.revoke']);
    await rbac.assign(SYSTEM, userId, leadRole, TENANT);
    const editor = (await rbac.createRole(SYSTEM, { slug: 'editor', label: 'Editor' })).id;
    await rbac.grant(SYSTEM, editor, ['auth.revoke']);
    return { actor: { userId, tenantId: TENANT, via: 'session' }, leadRole, editor };
  }

  it('refuses an invite to a role with a leaf that the inviter does not hold', async () => {
    t = await testApp();
    const { actor } = await lead();
    const merger = (await t.app.get(RBAC).createRole(SYSTEM, { slug: 'merger', label: 'Merger' })).id;
    await t.app.get(RBAC).grant(SYSTEM, merger, ['auth.merge']);
    const err = await t.app
      .get(AUTH)
      .invite(actor, { email: 'ben@example.com', roleId: merger }, 'https://app.example.com', 'en')
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 403, code: 'auth.invite.not-held' });
  });

  it('refuses the accept when the inviter no longer holds every leaf of the role', async () => {
    t = await testApp();
    const { actor, leadRole, editor } = await lead();
    await t.app.get(AUTH).invite(actor, { email: 'ben@example.com', roleId: editor }, 'https://app.example.com', 'en');
    const token = lastUrlToken();
    await t.app.get(RBAC).revoke(SYSTEM, leadRole, ['auth.revoke']);
    const ben = await signIn('ben@example.com');
    const res = await ben.post(t, '/auth/invites/accept', { token });
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('auth.invite.not-held');
  });

  it('writes the assignment of an accepted invite with the inviter as the actor', async () => {
    t = await testApp();
    const { actor, editor } = await lead();
    await t.app.get(AUTH).invite(actor, { email: 'ben@example.com', roleId: editor }, 'https://app.example.com', 'en');
    const token = lastUrlToken();
    const ben = await signIn('ben@example.com');
    expect((await ben.post(t, '/auth/invites/accept', { token })).status).toBe(200);
    const benId = (await t.app.get(USERS).findByEmail(TENANT, 'ben@example.com'))?.id ?? '';
    const page = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'auth.invite.assign', limit: 5 });
    expect(page.rows.map((r) => ({ actorId: r.actorId, entityId: r.entityId, after: r.after }))).toEqual([{ actorId: actor.userId, entityId: benId, after: { roleId: editor } }]);
  });
});

describe('totp.requiredFor', () => {
  it('allows only the enrollment routes to a role holder without the second factor', async () => {
    t = await testApp({ auth: { totp: { requiredFor: ['operator'] }, secondFactor: { default: 'fake' } } });
    const jar = await signIn('op@example.com');
    const userId = (await t.app.get(USERS).findByEmail(TENANT, 'op@example.com'))?.id ?? '';
    const rbac = t.app.get(RBAC);
    const role = await rbac.createRole(SYSTEM, { slug: 'operator', label: 'Operator' });
    await rbac.assign(SYSTEM, userId, role.id, TENANT);
    const blocked = await jar.get(t, '/auth/sessions');
    expect(blocked.status).toBe(403);
    expect(await codeOf(blocked)).toBe('auth.totp.required');
    expect((await jar.get(t, '/auth/session')).status).toBe(200);
    (t.app.get(AUTH_SECOND_FACTORS).driver() as FakeSecondFactor).enable(userId, '135790');
    expect((await jar.get(t, '/auth/sessions')).status).toBe(200);
  });
});

describe('GET /auth/activity', () => {
  it('gives the time zone of the user with the events', async () => {
    t = await testApp();
    const jar = await signIn('ada@example.com');
    expect((await jar.post(t, '/auth/timezone', { timezone: 'Asia/Tokyo' })).status).toBe(200);
    const body = (await (await jar.get(t, '/auth/activity')).json()) as { timezone: string; events: unknown[] };
    expect(body.timezone).toBe('Asia/Tokyo');
  });
});
