import { buildHonoApp, type RouteTable, routes } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authConfig } from '../../../src/config.mts';
import { AUTH, AUTH_SECOND_FACTORS, authRoutes, routeAudience, sessionAudience, SESSIONS, USERS } from '../../../src/index.mts';
import { namedAudiences } from '../../../src/services/audiences.mts';
import type { FakeSecondFactor } from '../../../src/testing/index.mts';
import { closeApps, formFields, Jar, lastLinkToken, SECRET, TENANT, type TestApp, testApp } from '../../support/app.mts';

const OPERATOR = { cookie: '__Host-lw_operator', idleMs: 900_000, absoluteMs: 28_800_000 };
const OPERATOR_AUTH = '/operator/auth';

/** One route of the audience `default` and one of the audience `operator`. Each gives the user of its session. */
const table: RouteTable = routes((r) => {
  r.group({ auth: 'session' }, (g) => g.get('/me', ({ ctx }) => ({ user: ctx.actor?.id })));
  r.group({ prefix: '/operator', auth: 'session', middleware: [sessionAudience('operator')] }, (g) => g.get('/me', ({ ctx }) => ({ user: ctx.actor?.id })));
});

function sessionsOf(audiences: Record<string, unknown>) {
  return authConfig.parse({ secret: SECRET, sessions: { audiences } }).sessions;
}

/** The error codes of an error and of its causes, outer first. */
function codesOf(err: unknown): string[] {
  const codes: string[] = [];
  for (let e = err; e instanceof Error; e = e.cause) if (e instanceof LaunchwrightError) codes.push(e.code);
  return codes;
}

function twoAudiences(opts: { clock?: FakeClock; operator?: Record<string, unknown>; auth?: Record<string, unknown> } = {}): Promise<TestApp> {
  return testApp({
    ...(opts.clock !== undefined ? { clock: opts.clock } : {}),
    auth: { ...opts.auth, sessions: { audiences: { operator: { ...OPERATOR, ...opts.operator } } } },
    mount: (app) => [authRoutes(app, { audience: 'operator', prefix: OPERATOR_AUTH }), table],
  });
}

/** Signs in with a magic link through the auth routes under `prefix`, as a browser does. */
async function signIn(t: TestApp, jar: Jar, email: string, prefix = '/auth'): Promise<Response> {
  await jar.post(t, `${prefix}/magic-link`, { email });
  const link = `${prefix}/magic-link/${lastLinkToken(t)}`;
  expect(t.mail().last().message.text).toContain(`https://app.example.com${link}`);
  const page = await jar.get(t, link);
  return jar.form(t, link, formFields(await page.text()));
}

async function codeOf(res: Response): Promise<string | undefined> {
  return ((await res.json()) as { error?: { code?: string } }).error?.code;
}

afterEach(closeApps);

describe('namedAudiences', () => {
  it('gives an audience its cookie and the top-level lifetimes that it leaves out', () => {
    const sessions = sessionsOf({ operator: OPERATOR });
    expect(namedAudiences(sessions)).toEqual({
      operator: { ...OPERATOR, touchMs: sessions.touchMs, shortMs: sessions.shortMs, totpRequired: false },
    });
  });

  it('refuses an audience named default with auth.config', () => {
    expect(() => namedAudiences(sessionsOf({ default: { cookie: '__Host-lw_other' } }))).toThrowError(expect.objectContaining({ code: 'auth.config' }));
  });

  it('refuses a cookie name that two audiences share', () => {
    const twice = sessionsOf({ operator: OPERATOR, partner: { cookie: OPERATOR.cookie } });
    expect(() => namedAudiences(twice)).toThrowError(expect.objectContaining({ code: 'auth.config', context: expect.objectContaining({ audiences: ['operator', 'partner'] }) }));
    const asDefault = sessionsOf({ operator: { cookie: '__Host-lw_session' } });
    expect(() => namedAudiences(asDefault)).toThrowError(expect.objectContaining({ code: 'auth.config', context: expect.objectContaining({ audiences: ['default', 'operator'] }) }));
  });

  it('fails the boot of an app whose audiences share a cookie name or use the name default', async () => {
    const shared = await testApp({ auth: { sessions: { audiences: { operator: { cookie: '__Host-lw_session' } } } } }).catch((err: unknown) => err);
    expect(codesOf(shared)).toContain('auth.config');
    const named = await testApp({ auth: { sessions: { audiences: { default: { cookie: '__Host-lw_other' } } } } }).catch((err: unknown) => err);
    expect(codesOf(named)).toContain('auth.config');
  });
});

describe('sessionAudience', () => {
  it('names the audience of a route, and the inner group wins', () => {
    const built = routes((r) => {
      r.get('/open', () => ({}));
      r.group({ middleware: [sessionAudience('operator')] }, (g) => {
        g.get('/outer', () => ({}));
        g.group({ middleware: [sessionAudience('partner')] }, (p) => p.get('/inner', () => ({})));
      });
    });
    expect(built.routes.map((route) => [route.path, routeAudience(route)])).toEqual([
      ['/open', 'default'],
      ['/outer', 'operator'],
      ['/inner', 'partner'],
    ]);
    expect(routeAudience(undefined)).toBe('default');
  });

  it('fails the route build for an audience that config does not hold', async () => {
    const t = await twoAudiences();
    const partner = routes((r) => r.group({ auth: 'session', middleware: [sessionAudience('partner')] }, (g) => g.get('/partner/me', () => ({}))));
    expect(() => buildHonoApp(t.app, [partner])).toThrowError(expect.objectContaining({ code: 'auth.audience.unknown' }));
    expect(() => authRoutes(t.app, { audience: 'partner', prefix: '/partner/auth' })).toThrowError(expect.objectContaining({ code: 'auth.audience.unknown' }));
  });
});

describe('session audiences on requests', () => {
  let clock: FakeClock;

  beforeEach(() => {
    clock = fakeClock('2026-11-11T10:00:01Z');
  });

  it('accepts only the cookie and the sessions of the audience of the route', async () => {
    const t = await twoAudiences({ clock });
    // One browser: the device key is the same in both audiences.
    const jar = new Jar({ headers: { 'x-lw-device': 'device-key-0001' } });
    await signIn(t, jar, 'ada@example.com');
    expect((await jar.get(t, '/me')).status).toBe(200);
    expect((await jar.get(t, '/operator/me')).status).toBe(401);

    await signIn(t, jar, 'ada@example.com', OPERATOR_AUTH);
    expect([...jar.cookies.keys()]).toEqual(expect.arrayContaining(['__Host-lw_session', OPERATOR.cookie]));
    expect((await jar.get(t, '/operator/me')).status).toBe(200);
    expect((await jar.get(t, '/me')).status).toBe(200);
    const user = await t.app.get(USERS).findByEmail(TENANT, 'ada@example.com');
    const live = await t.app.get(SESSIONS).list(TENANT, user?.id ?? '');
    expect(live.map((s) => s.audience).sort()).toEqual(['default', 'operator']);

    const swapped = new Jar();
    swapped.cookies.set(OPERATOR.cookie, jar.cookies.get('__Host-lw_session') ?? '');
    swapped.cookies.set('__Host-lw_session', jar.cookies.get(OPERATOR.cookie) ?? '');
    expect((await swapped.get(t, '/operator/me')).status).toBe(401);
    expect((await swapped.get(t, '/me')).status).toBe(401);
  });

  it('answers 401 for a bearer token of another audience', async () => {
    const t = await twoAudiences({ clock });
    const user = await t.app.get(USERS).create(TENANT, { email: 'bea@example.com' });
    const sessions = t.app.get(SESSIONS);
    const plain = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {}, transport: 'bearer' });
    const operator = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {}, transport: 'bearer', audience: 'operator' });
    const get = (path: string, token: string) => t.request(path, { headers: { authorization: `Session ${token}` } });
    expect((await get('/me', plain.token)).status).toBe(200);
    expect((await get('/operator/me', plain.token)).status).toBe(401);
    expect((await get('/operator/me', operator.token)).status).toBe(200);
    expect((await get('/me', operator.token)).status).toBe(401);
  });

  it('ends only the session of its audience at sign-out and leaves the other cookie', async () => {
    const t = await twoAudiences({ clock });
    const jar = new Jar();
    await signIn(t, jar, 'ada@example.com');
    await signIn(t, jar, 'ada@example.com', OPERATOR_AUTH);
    expect((await jar.post(t, `${OPERATOR_AUTH}/sign-out`)).status).toBe(204);
    expect(jar.cookies.has(OPERATOR.cookie)).toBe(false);
    expect(jar.cookies.has('__Host-lw_session')).toBe(true);
    expect((await jar.get(t, '/operator/me')).status).toBe(401);
    expect((await jar.get(t, '/me')).status).toBe(200);
  });

  it('ends a session at the idle lifetime of its own audience', async () => {
    const t = await twoAudiences({ clock });
    const jar = new Jar();
    await signIn(t, jar, 'ada@example.com');
    await signIn(t, jar, 'ada@example.com', OPERATOR_AUTH);
    await clock.advance(OPERATOR.idleMs - 1000);
    expect((await jar.get(t, '/operator/me')).status).toBe(200);
    await clock.advance(OPERATOR.idleMs);
    expect((await jar.get(t, '/operator/me')).status).toBe(401);
    expect((await jar.get(t, '/me')).status).toBe(200);
  });

  it('ends a session at the absolute lifetime of its own audience', async () => {
    const t = await twoAudiences({ clock });
    const sessions = t.app.get(SESSIONS);
    const user = await t.app.get(USERS).create(TENANT, { email: 'cy@example.com' });
    const plain = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
    const operator = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {}, audience: 'operator' });
    expect(operator.session.expiresAt.getTime() - operator.session.createdAt.getTime()).toBe(OPERATOR.absoluteMs);
    expect(plain.session.expiresAt.getTime() - plain.session.createdAt.getTime()).toBe(sessions.settings.absoluteMs);
    // Each step is shorter than the idle lifetime, so only the absolute lifetime can end the session.
    const step = OPERATOR.idleMs / 2;
    for (let passed = step; passed < OPERATOR.absoluteMs; passed += step) {
      await clock.advance(step);
      expect(await sessions.verify(operator.token, { audience: 'operator' })).not.toBeNull();
    }
    await clock.advance(step);
    expect(await sessions.verify(operator.token, { audience: 'operator' })).toBeNull();
    expect(await sessions.verify(plain.token)).not.toBeNull();
  });

  it('gives a session without a second factor only the enrollment routes in an audience with totpRequired', async () => {
    const t = await twoAudiences({ clock, operator: { totpRequired: true }, auth: { secondFactor: { default: 'fake' } } });
    const jar = new Jar();
    await signIn(t, jar, 'ada@example.com');
    await signIn(t, jar, 'ada@example.com', OPERATOR_AUTH);
    const refused = await jar.get(t, '/operator/me');
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe('auth.totp.required');
    expect((await jar.get(t, `${OPERATOR_AUTH}/sessions`)).status).toBe(403);
    expect((await jar.get(t, `${OPERATOR_AUTH}/session`)).status).toBe(200);
    expect((await jar.post(t, `${OPERATOR_AUTH}/totp/enroll`)).status).toBe(200);
    expect((await jar.get(t, '/me')).status).toBe(200);

    const user = await t.app.get(USERS).findByEmail(TENANT, 'ada@example.com');
    (t.app.get(AUTH_SECOND_FACTORS).driver() as FakeSecondFactor).enable(user?.id ?? '', '135790');
    expect((await jar.get(t, '/operator/me')).status).toBe(200);
  });

  it('keeps an impersonation in the audience of the session that starts it', async () => {
    const t = await twoAudiences({ clock });
    const sessions = t.app.get(SESSIONS);
    const users = t.app.get(USERS);
    const admin = await users.create(TENANT, { email: 'admin@example.com' });
    const target = await users.create(TENANT, { email: 'dee@example.com' });
    const own = await sessions.create({ tenantId: TENANT, userId: admin.id, method: 'test', place: {}, audience: 'operator' });
    const system = { userId: admin.id, tenantId: TENANT, via: 'system' as const, audience: sessions.actorOf(own.session).audience };
    const { token, session } = await t.app.get(AUTH).impersonate(system, target.id, {});
    expect(session.audience).toBe('operator');
    const jar = new Jar();
    jar.cookies.set(OPERATOR.cookie, token);
    expect(await (await jar.get(t, '/operator/me')).json()).toEqual({ user: target.id });
    jar.cookies.set('__Host-lw_session', token);
    expect((await jar.get(t, '/me')).status).toBe(401);
  });
});
