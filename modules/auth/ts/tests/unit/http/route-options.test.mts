// Config `auth.routes.options`: the admission class, the rate limit, the body limit and the timeout
// of one route by id. An option never changes the auth of the route.
import { MemoryRateStore, RATE_STORE } from '@launchwrighthq/http';
import { type App, BootError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { authRoutes, authRouteTable } from '../../../src/index.mts';
import { closeApps, Jar, type TestApp, testApp } from '../../support/app.mts';

afterEach(closeApps);

const register = (app: App): void => void app.instance(RATE_STORE, new MemoryRateStore());

const withOptions = (options: Record<string, unknown>, routes: Record<string, unknown> = {}, http?: Record<string, unknown>): Promise<TestApp> =>
  testApp({ register, auth: { routes: { options, ...routes } }, ...(http !== undefined ? { http } : {}) });

const codeOf = async (res: Response): Promise<[number, string]> => [res.status, ((await res.json()) as { error: { code: string } }).error.code];

describe('auth.routes.options', () => {
  it('puts one route in an admission class and leaves the others in theirs', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const t = await withOptions(
      { options: { admission: 'single' } },
      { replace: { options: () => held.then(() => ({ ok: true })) } },
      { admission: { classes: { single: { maxInFlight: 1 } } } },
    );
    const first = t.request('/auth/options');
    try {
      expect(await codeOf(await t.request('/auth/options'))).toEqual([503, 'http.admission.full']);
      expect((await t.request('/auth/link-csrf')).status).toBe(200);
    } finally {
      release();
    }
    expect((await first).status).toBe(200);
  });

  it('limits the rate of one route', async () => {
    const t = await withOptions({ options: { rateLimit: '2/1h' } });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await t.request('/auth/options', {}, '203.0.113.7')).status);
    expect(statuses).toEqual([200, 200, 429]);
    expect((await t.request('/auth/link-csrf', {}, '203.0.113.7')).status).toBe(200);
  });

  it('keeps the built-in attempt limit of a sign-in route beside its rate limit', async () => {
    const t = await testApp({
      register,
      auth: { methods: { default: 'email-otp', drivers: { 'email-otp': { perEmail: '1/1h' } } }, routes: { options: { 'otp.request': { rateLimit: '100/1h' } } } },
    });
    const jar = new Jar({ remoteAddr: '203.0.113.7' });
    expect((await jar.post(t, '/auth/otp', { email: 'ada@example.com' })).status).toBe(202);
    expect(await codeOf(await jar.post(t, '/auth/otp', { email: 'ada@example.com' }))).toEqual([429, 'auth.rate.limited']);
  });

  it('limits the body and the time of one route', async () => {
    const t = await withOptions({ 'otp.request': { bodyLimit: 16 }, options: { timeout: 20 } }, { replace: { options: () => new Promise(() => undefined) } });
    const jar = new Jar();
    expect(await codeOf(await jar.post(t, '/auth/otp', { email: 'a-long-address@example.com' }))).toEqual([413, 'http.body.too_large']);
    expect((await jar.post(t, '/auth/magic-link', { email: 'a-long-address@example.com' })).status).toBe(202);
    expect(await codeOf(await t.request('/auth/options'))).toEqual([504, 'http.timeout']);
  });

  it('applies to each mount, under a moved prefix too', async () => {
    const t = await withOptions({ options: { admission: 'critical' } }, { prefix: '/account/auth' });
    const second = authRoutes(t.app, { prefix: '/operator/auth', handoff: false });
    for (const [table, path] of [
      [authRoutes(t.app), '/account/auth/options'],
      [second, '/operator/auth/options'],
    ] as const) {
      expect(table.routes.find((r) => r.id === 'options')).toMatchObject({ path, admission: 'critical' });
    }
  });

  it('keeps the auth and the permission of every route', async () => {
    const all = Object.fromEntries(authRouteTable.routes.map((r) => [r.id, { admission: 'critical', rateLimit: '1000/1m', bodyLimit: '1mb', timeout: 5_000 }]));
    const t = await withOptions(all);
    const gates = (routes: typeof authRouteTable.routes): unknown[] => routes.map((r) => [r.id, r.auth, r.permission, r.csrf]);
    expect(gates(authRoutes(t.app).routes)).toEqual(gates(authRouteTable.routes));
    expect(await codeOf(await t.request('/auth/session'))).toEqual([401, 'auth.unauthenticated']);
  });

  it.each(['auth', 'permission', 'csrf', 'middleware'])('refuses the option %s at boot', async (key) => {
    const err = await withOptions({ 'session.current': { [key]: false } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as Error).message).toContain(`auth.routes.options.session.current.${key}`);
  });

  it('refuses an unknown route id, class and policy before the app serves', async () => {
    await expect(withOptions({ 'session.curent': { admission: 'critical' } })).rejects.toMatchObject({ code: 'http.route.unknown', message: expect.stringContaining('"session.curent"') });
    await expect(withOptions({ options: { admission: 'nope' } })).rejects.toMatchObject({ code: 'http.admission.class' });
    await expect(withOptions({ options: { rateLimit: 'no.such.policy' } })).rejects.toMatchObject({ code: 'http.rate.policy' });
  });
});
