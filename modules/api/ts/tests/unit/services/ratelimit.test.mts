// The per-caller buckets with named policies of the `ratelimit` module (RATE_POLICIES of `http`).
import { buildHonoApp, httpProvider, RATE_POLICIES, type RatePolicies, type RateSubject, type RateTake, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, LOGGER, provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { apiConfig, endpoint } from '../../../src/index.mts';
import { bootApi, EDITOR, quiet, READER, type TestApi } from '../../support/api.mts';

/** RATE_POLICIES with fixed limits per policy name, counted per subject `api-key`. It records the subjects. */
function policies(limits: Record<string, number>, seen: RateSubject[], costs: Array<[string, number | undefined]> = []): RatePolicies {
  const counts = new Map<string, number>();
  return {
    has: (name) => Object.hasOwn(limits, name),
    async take(name, subject, opts) {
      seen.push(subject);
      costs.push([name, opts?.cost]);
      const key = `${name}|${subject['api-key'] ?? ''}`;
      const used = (counts.get(key) ?? 0) + (opts?.cost ?? 1);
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

describe('an endpoint with several rate limits', () => {
  const send = endpoint({
    summary: 'Send',
    permission: null,
    rateLimit: ['send.caller', { policy: 'send.tenant', cost: 5 }, '3/min'],
    handle: () => ({ ok: true }),
  });
  const table = routes((r) => r.api({ version: 'v1' }, (a) => a.get('/send', send)));

  it('charges each entry in order with its cost, and answers 429 for the first one over', async () => {
    api = await bootApi({}, 'test', [table]);
    const costs: Array<[string, number | undefined]> = [];
    api.app.instance(RATE_POLICIES, policies({ 'send.caller': 9, 'send.tenant': 10 }, [], costs));
    const status = async (): Promise<number> => (await api!.hono.request('/v1/send')).status;
    expect([await status(), await status()]).toEqual([200, 200]);
    const over = await api.hono.request('/v1/send');
    expect([over.status, over.headers.get('x-ratelimit-limit')]).toEqual([429, '10']);
    expect(costs.slice(0, 2)).toEqual([['send.caller', undefined], ['send.tenant', 5]]);
  });

  it('gives the earlier policies back when a later entry refuses', async () => {
    api = await bootApi({}, 'test', [table]);
    const back: string[] = [];
    const refund = async (take: RateTake): Promise<boolean> => back.push(take.policy) > 0;
    api.app.instance(RATE_POLICIES, { ...policies({ 'send.caller': 99, 'send.tenant': 10 }, []), refund });
    const codes: number[] = [];
    for (let i = 0; i < 3; i += 1) codes.push((await api.hono.request('/v1/send')).status);
    expect([codes, back]).toEqual([[200, 200, 429], ['send.caller']]);
  });

  it('gives the policies back when an inline rate after them refuses', async () => {
    api = await bootApi({}, 'test', [table]);
    const back: string[] = [];
    const refund = async (take: RateTake): Promise<boolean> => back.push(take.policy) > 0;
    api.app.instance(RATE_POLICIES, { ...policies({ 'send.caller': 99, 'send.tenant': 99 }, []), refund });
    for (let i = 0; i < 4; i += 1) await api.hono.request('/v1/send');
    expect(back).toEqual(['send.caller', 'send.tenant']);
  });

  it('answers 429 and logs when the refund fails', async () => {
    api = await bootApi({}, 'test', [table]);
    const lines: string[] = [];
    api.app.instance(LOGGER, jsonLogger({ write: (line) => void lines.push(line) }));
    api.app.instance(RATE_POLICIES, { ...policies({ 'send.caller': 99, 'send.tenant': 1 }, []), refund: () => Promise.reject(new Error('the store is down')) });
    expect((await api.hono.request('/v1/send')).status).toBe(429);
    expect(lines.join('')).toContain('api.rate.refund_failed');
  });

  it('counts an inline rate of the list too', async () => {
    api = await bootApi({}, 'test', [table]);
    api.app.instance(RATE_POLICIES, policies({ 'send.caller': 99, 'send.tenant': 99 }, []));
    const codes: number[] = [];
    for (let i = 0; i < 4; i += 1) codes.push((await api.hono.request('/v1/send')).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  it('names every limit in the metadata', () => {
    expect([send.rateLimit, send.rateCharges]).toEqual(['send.caller, send.tenant (cost 5), 3/min', [{ policy: 'send.caller' }, { policy: 'send.tenant', cost: 5 }, { policy: '3/min' }]]);
    expect('rateLimit' in endpoint({ summary: 'x', permission: null, rateLimit: [], handle: () => null })).toBe(false);
  });

  it('refuses a cost that no bucket can take when the endpoint is declared', () => {
    const declare = (policy: string, cost: number) => () => endpoint({ summary: 'x', permission: null, rateLimit: [{ policy, cost }], handle: () => null });
    for (const [policy, cost] of [['a', 0], ['a', 1.5], ['60/min', 2]] as const) {
      expect(declare(policy, cost)).toThrow(expect.objectContaining({ code: 'api.endpoint.rate' }));
    }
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
