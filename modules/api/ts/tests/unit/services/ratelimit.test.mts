// The per-caller buckets with named policies of the `ratelimit` module (RATE_POLICIES of `http`).
import { buildHonoApp, httpProvider, RATE_POLICIES, type RatePolicies, type RateSubject, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { apiConfig, endpoint } from '../../../src/index.mts';
import { bootApi, EDITOR, quiet, READER, type TestApi } from '../../support/api.mts';

/** RATE_POLICIES with fixed limits per policy name, counted per subject `api-key`. It records the subjects. */
function policies(limits: Record<string, number>, seen: RateSubject[]): RatePolicies {
  const counts = new Map<string, number>();
  return {
    has: (name) => Object.hasOwn(limits, name),
    async take(name, subject) {
      seen.push(subject);
      const key = `${name}|${subject['api-key'] ?? ''}`;
      const used = (counts.get(key) ?? 0) + 1;
      const limit = limits[name] as number;
      const ok = used <= limit;
      if (ok) counts.set(key, used);
      return { ok, policy: name, limit, remaining: Math.max(0, limit - Math.min(used, limit)), resetAt: 1_800_000_060_000, retryAfterMs: ok ? 0 : 30_000 };
    },
    async peek(name) {
      return { ok: true, policy: name, limit: 1, remaining: 1, resetAt: 0, retryAfterMs: 0 };
    },
    route: () => {
      throw new Error('not used');
    },
  };
}

let api: TestApi | undefined;
afterEach(async () => {
  // A test that boots no app leaves api undefined, so it closes nothing.
  await api?.close();
  api = undefined;
});

describe('api per-caller buckets with ratelimit policies', () => {
  it('uses the policy that config api.rateLimit names, one bucket per caller', async () => {
    api = await bootApi({ api: { rateLimit: 'api.callers' } });
    const seen: RateSubject[] = [];
    api.app.instance(RATE_POLICIES, policies({ 'api.callers': 2 }, seen));
    const editor = { 'x-test-user': EDITOR.userId };
    const reader = { 'x-test-user': READER.userId };
    expect((await api.hono.request('/v1/ping', { headers: editor })).status).toBe(200);
    expect((await api.hono.request('/v1/ping', { headers: editor })).status).toBe(200);
    const over = await api.hono.request('/v1/ping', { headers: editor });
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).toBe('30');
    expect(over.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(await over.json()).toMatchObject({ error: { code: 'api.rate.limited' } });
    expect((await api.hono.request('/v1/ping', { headers: reader })).status).toBe(200);
    expect(seen[0]).toMatchObject({ 'api-key': `user:${EDITOR.userId}`, user: EDITOR.userId, tenant: EDITOR.tenantId, route: 'all' });
  });

  it('uses policy api.default when api.rateLimit is absent', async () => {
    api = await bootApi();
    api.app.instance(RATE_POLICIES, policies({ 'api.default': 1 }, []));
    expect((await api.hono.request('/v1/ping')).status).toBe(200);
    expect((await api.hono.request('/v1/ping')).status).toBe(429);
  });

  it('keeps the inline rate without ratelimit, and fails a policy name it cannot resolve', async () => {
    api = await bootApi({ api: { rateLimit: '1/min' } });
    expect((await api.hono.request('/v1/ping')).status).toBe(200);
    expect((await api.hono.request('/v1/ping')).status).toBe(429);
    await api.close();
    api = await bootApi({ api: { rateLimit: 'api.missing' } });
    expect((await api.hono.request('/v1/ping')).status).toBe(500);
  });

  it('accepts a policy name on an endpoint and still checks an inline rate', () => {
    expect(() => endpoint({ summary: 'x', permission: null, rateLimit: 'api.search', handle: () => null })).not.toThrow();
    expect(() => endpoint({ summary: 'x', permission: null, rateLimit: '0/min', handle: () => null })).toThrow(expect.objectContaining({ code: 'http.rate.invalid' }));
  });
});

describe('endpoint inline rates in a deployed app', () => {
  // Declares section `api` without the db, rbac and audit providers that apiProvider requires.
  const apiSection = provider({ name: 'api-section', config: { section: 'api', schema: apiConfig }, register: () => undefined });
  const deployed = async (config: Record<string, unknown> = {}): Promise<App> => {
    const app = createApp({ providers: [httpProvider, fixedSizingProvider, apiSection], config: { ...config, kernel: { deployedEnvs: ['production'], ...(config['kernel'] as object | undefined) } }, env: 'production', logger: quiet });
    await app.boot();
    return app;
  };
  const ping = (rateLimit?: string) =>
    routes((r) => r.get('/v1/ping', endpoint({ summary: 'Ping', permission: null, ...(rateLimit !== undefined ? { rateLimit } : {}), handle: () => ({ ok: true }) }), { id: 'ping' }));

  it('fails buildHonoApp with kernel.driver.local for an endpoint rate in memory', async () => {
    const app = await deployed();
    expect(() => buildHonoApp(app, [ping('5/min')])).toThrow(expect.objectContaining({ code: 'kernel.driver.local', context: expect.objectContaining({ module: 'http', key: 'ratelimit.store' }) }));
  });

  it('fails buildHonoApp for an inline config api.rateLimit in memory', async () => {
    const app = await deployed({ api: { rateLimit: '100/min' } });
    expect(() => buildHonoApp(app, [ping()])).toThrow(/route "ping" has the inline rate limit 100\/min/);
  });

  it('accepts an endpoint rate in memory when kernel.allowLocalDrivers names http.rate.memory', async () => {
    const app = await deployed({ kernel: { allowLocalDrivers: ['http.rate.memory'] } });
    expect(() => buildHonoApp(app, [ping('5/min')])).not.toThrow();
  });

  it('accepts an endpoint that names a policy, which counts in the ratelimit store', async () => {
    const app = await deployed();
    expect(() => buildHonoApp(app, [ping('api.search')])).not.toThrow();
  });
});
