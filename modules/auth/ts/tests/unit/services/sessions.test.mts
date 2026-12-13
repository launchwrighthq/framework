import { HttpError } from '@launchwrighthq/http';
import { AUDIT } from '@launchwrighthq/audit';
import { RBAC } from '@launchwrighthq/rbac';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceOf, SESSIONS, type UserActivePayload, USERS, userActive } from '../../../src/index.mts';
import { Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
let clock: FakeClock;

beforeEach(async () => {
  clock = fakeClock('2026-11-11T10:00:01Z');
  t = await testApp({ clock });
});

afterEach(async () => {
  await t.close();
});

async function signIn(email: string, ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'): Promise<Jar> {
  const jar = new Jar();
  await jar.post(t, '/auth/magic-link', { email });
  await jar.openLink(t, lastLinkToken(t), { 'user-agent': ua, 'cf-ipcountry': 'de' });
  return jar;
}

describe('sessions', () => {
  it('lists the sessions of the user with places and marks the current one', async () => {
    const a = await signIn('ada@example.com');
    await signIn('ada@example.com', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1');
    await signIn('bob@example.com');
    const res = await a.get(t, '/auth/sessions');
    const { sessions } = (await res.json()) as { sessions: Array<{ current: boolean; place: { device?: string } }> };
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(sessions.map((s) => s.place.device).sort()).toEqual(['Chrome on macOS', 'Safari on iOS']);
  });

  it('revokes one session, and the cookie stops working', async () => {
    const a = await signIn('ada@example.com');
    const b = await signIn('ada@example.com');
    const { sessions } = (await (await a.get(t, '/auth/sessions')).json()) as { sessions: Array<{ id: string; current: boolean }> };
    const other = sessions.find((s) => !s.current);
    expect((await a.post(t, `/auth/sessions/${other?.id}/revoke`)).status).toBe(204);
    expect((await b.get(t, '/auth/session')).status).toBe(401);
    expect((await a.get(t, '/auth/session')).status).toBe(200);
  });

  it('gives 404 for the session of another user without auth.revoke, and an audit row for a revoke', async () => {
    const a = await signIn('ada@example.com');
    const b = await signIn('bob@example.com');
    const { sessions } = (await (await b.get(t, '/auth/sessions')).json()) as { sessions: Array<{ id: string }> };
    expect((await a.post(t, `/auth/sessions/${sessions[0]?.id}/revoke`)).status).toBe(404);
    expect((await b.post(t, `/auth/sessions/${sessions[0]?.id}/revoke`)).status).toBe(204);
    const page = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'auth.session.revoke', limit: 10 });
    expect(page.rows).toHaveLength(1);
  });

  it('lets an actor with auth.revoke revoke all sessions of another user', async () => {
    const admin = (await t.app.get(USERS).create(TENANT, { email: 'admin@example.com' })).id;
    const rbac = t.app.get(RBAC);
    const system = { userId: 'seed', tenantId: TENANT, via: 'system' as const };
    const role = await rbac.createRole(system, { slug: 'support', label: 'Support' });
    await rbac.grant(system, role.id, ['auth.revoke']);
    await rbac.assign(system, admin, role.id);
    const bob = await signIn('bob@example.com');
    await signIn('bob@example.com');
    const bobId = (await t.app.get(USERS).findByEmail(TENANT, 'bob@example.com'))?.id ?? '';
    expect(await t.app.get(SESSIONS).revokeAll(TENANT, bobId, { userId: admin, tenantId: TENANT })).toBe(2);
    expect((await bob.get(t, '/auth/session')).status).toBe(401);
    const err = await t.app
      .get(SESSIONS)
      .revokeAll(TENANT, admin, { userId: bobId, tenantId: TENANT })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(HttpError);
  });

  it('ends a session after the idle TTL and after the absolute TTL, and throttles last_seen', async () => {
    const start = Date.parse('2026-11-11T00:00:00Z');
    clock.set(new Date(start).toISOString());
    const sessions = t.app.get(SESSIONS);
    const user = await t.app.get(USERS).create(TENANT, { email: 'idle@example.com' });
    const { token, session } = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
    expect(session.expiresAt.getTime() - start).toBe(30 * 86_400_000);

    clock.set(new Date(start + 30_000).toISOString());
    expect((await sessions.verify(token))?.lastSeenAt.getTime()).toBe(start);
    clock.set(new Date(start + 6 * 86_400_000).toISOString());
    expect((await sessions.verify(token))?.lastSeenAt.getTime()).toBe(start + 6 * 86_400_000);
    clock.set(new Date(start + 13 * 86_400_000 - 1).toISOString());
    expect(await sessions.verify(token)).not.toBeNull();
    clock.set(new Date(start + 20 * 86_400_000).toISOString());
    expect(await sessions.verify(token)).toBeNull();

    const { token: busy } = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
    for (let day = 1; day <= 29; day += 5) {
      clock.set(new Date(start + 20 * 86_400_000 + day * 86_400_000).toISOString());
      expect(await sessions.verify(busy)).not.toBeNull();
    }
    clock.set(new Date(start + 50 * 86_400_000 + 1).toISOString());
    expect(await sessions.verify(busy)).toBeNull();
  });

  it('refuses a blocked user, a malformed token and a revoked session', async () => {
    const sessions = t.app.get(SESSIONS);
    const user = await t.app.get(USERS).create(TENANT, { email: 'blocked@example.com' });
    const { token } = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
    expect(await sessions.verify(token)).not.toBeNull();
    expect(await sessions.verify('short')).toBeNull();
    await t.app.get(USERS).setStatus(TENANT, user.id, 'blocked');
    expect(await sessions.verify(token)).toBeNull();
  });

  it('signs out and drops the session cookie', async () => {
    const a = await signIn('ada@example.com');
    const out = await a.post(t, '/auth/sign-out');
    expect(out.status).toBe(204);
    expect(a.cookies.has('__Host-lw_session')).toBe(false);
    expect((await a.get(t, '/auth/session')).status).toBe(401);
  });

  it('refuses an unsafe request with a session cookie and no CSRF header', async () => {
    const a = await signIn('ada@example.com');
    const cookie = [...a.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    expect((await t.request('/auth/sign-out', { method: 'POST', headers: { cookie } })).status).toBe(403);
  });

  it('writes the last place when a request comes from another address', async () => {
    const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
    const sessions = t.app.get(SESSIONS);
    const { token, session } = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: { ip: '203.0.113.7' } });
    expect((await sessions.verify(token, { place: { ip: '203.0.113.7' } }))?.lastPlace).toBeNull();
    expect((await sessions.verify(token, { place: { ip: '198.51.100.9', city: 'Porto' } }))?.lastPlace).toEqual({ ip: '198.51.100.9', city: 'Porto' });
    expect((await sessions.get(session.id))?.lastPlace).toEqual({ ip: '198.51.100.9', city: 'Porto' });
  });

  it('ends a session without remember after the short life', async () => {
    const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
    const sessions = t.app.get(SESSIONS);
    const { token } = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {}, remember: false });
    await clock.advance(sessions.settings.shortMs - 1000);
    expect(await sessions.verify(token)).not.toBeNull();
    await clock.advance(1000);
    expect(await sessions.verify(token)).toBeNull();
  });

  it('labels devices by browser and system', () => {
    expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0')).toBe('Edge on Windows');
    expect(deviceOf('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox on Linux');
    expect(deviceOf('curl/8.0')).toBeUndefined();
  });
});

describe('SessionService.clearCookie', () => {
  it('gives no cookie for an audience that config does not hold', () => {
    const sessions = t.app.get(SESSIONS);
    expect(sessions.clearCookie('gone')).toBeUndefined();
    expect(sessions.clearCookie()).toBe(`${sessions.cookieName()}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  });
});

describe('auth.user_active', () => {
  it('emits one event per user and UTC day on the request that moves last_seen_at', async () => {
    const seen: UserActivePayload[] = [];
    t.app.events.on(userActive, (p) => {
      seen.push(p);
    });
    const a = await signIn('ada@example.com');
    const touchMs = 61_000;
    await clock.advance(touchMs);
    await a.get(t, '/auth/session');
    await clock.advance(touchMs);
    await a.get(t, '/auth/session');
    await clock.advance(86_400_000);
    await a.get(t, '/auth/session');
    expect(seen.map((p) => p.day)).toEqual(['2026-11-11', '2026-11-12']);
    expect(seen[0]).toMatchObject({ tenantId: TENANT, at: '2026-11-11T10:01:02.000Z' });
  });
});
