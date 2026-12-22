// Sign-in limits through named policies of the `ratelimit` module (RATE_POLICIES of `http`), the
// built-in policies in its store, and the fail-closed answer while the store is down.
import { CACHE, FakeCacheDriver } from '@launchwrighthq/cache';
import { RATE_POLICIES, type RatePolicies, type RateSubject } from '@launchwrighthq/http';
import { afterEach, describe, expect, it } from 'vitest';
import { limitAttempt, policyNames } from '../../../src/services/rate.mts';
import { Jar, TENANT, type TestApp, testApp } from '../../support/app.mts';

const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000bb';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** RATE_POLICIES with one limit per policy name, counted per whole subject. It records each take. */
function policies(limits: Record<string, number>, seen: Array<{ name: string; subject: RateSubject }>): RatePolicies {
  const counts = new Map<string, number>();
  return {
    has: (name) => Object.hasOwn(limits, name),
    async take(name, subject) {
      seen.push({ name, subject });
      const key = `${name}|${JSON.stringify(subject)}`;
      const used = (counts.get(key) ?? 0) + 1;
      const limit = limits[name] as number;
      if (used <= limit) counts.set(key, used);
      return { ok: used <= limit, policy: name, limit, remaining: 0, resetAt: 0, retryAfterMs: used <= limit ? 0 : 42_000 };
    },
    async peek(name) {
      return { ok: true, policy: name, limit: 1, remaining: 1, resetAt: 0, retryAfterMs: 0 };
    },
    route: () => {
      throw new Error('not used');
    },
  };
}

describe('auth sign-in limits with ratelimit policies', () => {
  it('looks for auth.<method>.<dimension>, then auth.sign-in.<dimension>', () => {
    expect(policyNames('password.email')).toEqual(['auth.password.email', 'auth.sign-in.email']);
    expect(policyNames('totp.user')).toEqual(['auth.totp.user', 'auth.sign-in.user']);
  });

  it('refuses with 429 and Retry-After from the policy, and the subject holds no email', async () => {
    t = await testApp();
    const seen: Array<{ name: string; subject: RateSubject }> = [];
    t.app.instance(RATE_POLICIES, policies({ 'auth.sign-in.email': 2 }, seen));
    const jar = new Jar();
    expect((await jar.post(t, '/auth/otp', { email: 'ada@example.com' })).status).toBe(202);
    expect((await jar.post(t, '/auth/otp', { email: 'ada@example.com' })).status).toBe(202);
    const third = await jar.post(t, '/auth/otp', { email: 'ada@example.com' });
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBe('42');
    expect(await third.json()).toMatchObject({ error: { code: 'auth.rate.limited' } });
    expect((await jar.post(t, '/auth/otp', { email: 'bob@example.com' })).status).toBe(202);
    expect(seen.every((s) => s.name === 'auth.sign-in.email')).toBe(true);
    expect(seen[0]?.subject.email).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(seen)).not.toContain('ada');
  });

  it('counts an email per tenant and an address over all tenants, for a policy keyed by one dimension', async () => {
    t = await testApp();
    const seen: Array<{ name: string; subject: RateSubject }> = [];
    const named = policies({ 'auth.sign-in.email': 9, 'auth.sign-in.ip': 9 }, seen);
    const deps = { cache: () => (t as TestApp).app.get(CACHE), policies: () => named, config: { limits: { failClosed: false } } };
    for (const tenantId of [TENANT, OTHER_TENANT]) {
      await limitAttempt(deps, { tenantId, ip: '192.0.2.1' }, 'password.email', '5/15m', 'ada@example.com', 0);
      await limitAttempt(deps, { tenantId, ip: '192.0.2.1' }, 'password.ip', '5/15m', '192.0.2.1', 0);
    }
    const [emailA, ipA, emailB, ipB] = seen.map((s) => s.subject);
    expect(emailB?.email).not.toBe(emailA?.email);
    expect([ipB?.ip, emailB?.ip]).toEqual([ipA?.ip, emailA?.ip]);
  });

  it('prefers the policy of the method', async () => {
    t = await testApp();
    const seen: Array<{ name: string; subject: RateSubject }> = [];
    t.app.instance(RATE_POLICIES, policies({ 'auth.email-otp.email': 1, 'auth.sign-in.email': 100 }, seen));
    const jar = new Jar();
    expect((await jar.post(t, '/auth/otp', { email: 'ada@example.com' })).status).toBe(202);
    expect((await jar.post(t, '/auth/otp', { email: 'ada@example.com' })).status).toBe(429);
    expect(seen.map((s) => s.name)).toEqual(['auth.email-otp.email', 'auth.email-otp.email']);
  });

  it('keeps the cache counters when no policy matches', async () => {
    t = await testApp();
    const seen: Array<{ name: string; subject: RateSubject }> = [];
    t.app.instance(RATE_POLICIES, policies({ 'api.default': 1 }, seen));
    const jar = new Jar();
    for (let i = 0; i < 3; i += 1) expect((await jar.post(t, '/auth/otp', { email: 'ada@example.com' })).status).toBe(202);
    expect(seen).toEqual([]);
  });
});

/** RATE_POLICIES with `ensure` and no named policy. It records each ensure, and denies every take while `down`. */
function builtinPolicies(ensured: Array<{ name: string; spec: string; onStoreError: string | undefined }>, state: { down: boolean }): RatePolicies {
  return {
    has: (name) => ensured.some((e) => e.name === name),
    ensure(name, spec, opts) {
      if (!ensured.some((e) => e.name === name)) ensured.push({ name, spec, onStoreError: opts.onStoreError });
    },
    async take(name) {
      const deny = state.down && ensured.find((e) => e.name === name)?.onStoreError === 'deny';
      return { ok: !deny, policy: name, limit: 1, remaining: 0, resetAt: 0, retryAfterMs: deny ? 60_000 : 0 };
    },
    async peek(name) {
      return { ok: true, policy: name, limit: 1, remaining: 1, resetAt: 0, retryAfterMs: 0 };
    },
    route: () => {
      throw new Error('not used');
    },
  };
}

describe('auth sign-in limits in the shared store', () => {
  it('counts in a built-in ratelimit policy when no named policy matches', async () => {
    t = await testApp();
    const ensured: Array<{ name: string; spec: string; onStoreError: string | undefined }> = [];
    t.app.instance(RATE_POLICIES, builtinPolicies(ensured, { down: false }));
    expect((await new Jar().post(t, '/auth/otp', { email: 'ada@example.com' })).status).toBe(202);
    expect(ensured[0]).toEqual({ name: 'auth:email-otp.email:5/15m', spec: '5/15m', onStoreError: 'allow' });
  });

  it('refuses sign-in while the ratelimit store is down with auth.limits.failClosed', async () => {
    t = await testApp({ auth: { limits: { failClosed: true } } });
    const state = { down: true };
    t.app.instance(RATE_POLICIES, builtinPolicies([], state));
    const res = await new Jar().post(t, '/auth/otp', { email: 'ada@example.com' });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: 'auth.rate.limited' } });
  });

  it('refuses sign-in while the cache is down with auth.limits.failClosed, and passes without it', async () => {
    const fake = new FakeCacheDriver();
    fake.down = true;
    t = await testApp({ auth: { limits: { failClosed: true } } });
    t.app.get(CACHE).extend('memory', () => fake);
    const closed = await new Jar().post(t, '/auth/otp', { email: 'ada@example.com' });
    expect(closed.status).toBe(503);
    expect(await closed.json()).toMatchObject({ error: { code: 'auth.rate.unavailable' } });
    await t.close();
    t = await testApp();
    t.app.get(CACHE).extend('memory', () => fake);
    expect((await new Jar().post(t, '/auth/otp', { email: 'ada@example.com' })).status).toBe(202);
  });
});
