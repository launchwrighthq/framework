import { describe, expect, it } from 'vitest';
import { ProxyFault, WebshareProxyProvider } from '../../../../src/index.mts';
import { fixture, recorded, recordedProbe, respond } from '../../../support/recorded.mts';

const W = fixture('routes', 'webshare.json');
const PAGE1 = W.routes[0].url as string;

function driver(cfg: Record<string, unknown> = {}, now = () => new Date('2026-11-11T10:00:00Z')) {
  const r = recorded(W.routes);
  return { d: new WebshareProxyProvider({ ...W.config, ...cfg }, { fetch: r.fetch, probeFetch: recordedProbe, now }), r };
}

async function fault(p: Promise<unknown>): Promise<ProxyFault> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ProxyFault);
  return err as ProxyFault;
}

describe('webshare driver', () => {
  it('reads every page with the Token header and keeps only valid proxies', async () => {
    const { d, r } = driver();
    const list = await d.inventory();
    expect(list.map((p) => p.id)).toEqual(['d-1001', 'd-1002', 'd-1003', 'd-1004']);
    expect(list[0]?.fields()).toEqual({
      id: 'd-1001',
      profile: 'webshare',
      driver: 'webshare',
      scheme: 'http',
      host: '198.51.100.11',
      port: W.routes[0].body.results[0].port,
      username: 'wsuser1',
      password: 'wspass-one',
      country: 'US',
      exitIp: '198.51.100.11',
    });
    expect(r.calls.map((c) => c.url)).toEqual([PAGE1, W.routes[1].url]);
    expect(r.calls[0]?.headers.authorization).toBe(`Token ${W.config.apiKey}`);
  });

  it('keeps the list for inventoryTtlMs', async () => {
    let now = Date.parse('2026-11-11T10:00:00Z');
    const { d, r } = driver({ inventoryTtlMs: 1000 }, () => new Date(now));
    await d.inventory();
    await d.inventory();
    expect(r.calls).toHaveLength(2);
    now += 1000;
    await d.inventory();
    expect(r.calls).toHaveLength(4);
  });

  it('sends plan_id and country_code__in', async () => {
    const r = recorded([]);
    const d = new WebshareProxyProvider({ ...W.config, planId: 77, countries: ['us', 'DE'] }, { fetch: r.fetch });
    await d.inventory().catch(() => undefined);
    const url = new URL(r.calls[0]?.url as string);
    expect(url.searchParams.get('plan_id')).toBe('77');
    expect(url.searchParams.get('country_code__in')).toBe('US,DE');
  });

  it('maps API failures to fault scopes and never shows the API key', async () => {
    const cases: Array<[string, string, string]> = [
      ['unauthorized', 'PROVIDER', 'proxy.webshare.request'],
      ['throttled', 'TRANSIENT', 'proxy.webshare.request'],
      ['server', 'TRANSIENT', 'proxy.webshare.request'],
      ['malformed', 'TRANSIENT', 'proxy.webshare.invalid'],
    ];
    for (const [name, scope, code] of cases) {
      const { d, r } = driver();
      r.override('GET', PAGE1, W.errors[name]);
      const err = await fault(d.inventory());
      expect({ name, fault: [err.code, err.scope] }).toEqual({ name, fault: [code, scope] });
      expect(JSON.stringify({ m: err.message, c: err.context })).not.toContain(W.config.apiKey);
    }
  });

  it('refuses a next link that leaves the list endpoint', async () => {
    const { d, r } = driver();
    r.override('GET', PAGE1, { status: 200, body: { ...W.routes[0].body, next: 'https://evil.example/api/v2/proxy/list/?page=2' } });
    expect((await fault(d.inventory())).code).toBe('proxy.webshare.invalid');
  });

  it('a network failure is a TRANSIENT fault', async () => {
    const d = new WebshareProxyProvider(W.config, {
      fetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      },
    });
    expect((await fault(d.inventory())).scope).toBe('TRANSIENT');
  });

  it('replace sends the addresses and the country to POST /v3/proxy/replace/', async () => {
    const { d, r } = driver();
    const [first] = await d.inventory();
    const result = await d.replace([first!], { country: 'us' });
    expect(result).toEqual({ id: '98315', state: 'validating', removed: null, added: null });
    expect(r.calls.at(-1)).toMatchObject({
      method: 'POST',
      url: 'https://proxy.webshare.io/api/v3/proxy/replace/',
      body: {
        to_replace: { type: 'ip_address', ip_addresses: ['198.51.100.11'], count: 1 },
        replace_with: [{ type: 'country', country_code: 'US', count: 1 }],
        dry_run: false,
      },
    });
    // The list is read again after a replacement.
    await d.inventory();
    expect(r.calls.at(-2)?.url).toBe(PAGE1);
    await expect(d.replace([])).rejects.toMatchObject({ code: 'proxy.webshare.replace.empty' });
  });

  it('a probe whose exit is not the listed address is a SESSION fault', async () => {
    const d = new WebshareProxyProvider(W.config, {
      fetch: recorded(W.routes).fetch,
      probeFetch: async () => respond({ status: 200, body: { ip: '203.0.113.200' } }),
    });
    const lease = await d.lease('session-1', { sticky: true });
    expect(await d.probe(lease.proxy)).toMatchObject({ ok: false, fault: 'SESSION', exitIp: '203.0.113.200' });
  });

  it('a probe through a dead proxy is SESSION and through a refusing account is PROVIDER', async () => {
    const refused = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
    const tunnel = Object.assign(new TypeError('fetch failed'), { cause: new Error('Proxy response (407) !== 200 when HTTP Tunneling') });
    for (const [err, scope] of [
      [refused, 'SESSION'],
      [tunnel, 'PROVIDER'],
    ] as const) {
      const d = new WebshareProxyProvider(W.config, {
        fetch: recorded(W.routes).fetch,
        probeFetch: async () => {
          throw err;
        },
      });
      const lease = await d.lease('session-1', { sticky: true });
      expect((await d.probe(lease.proxy)).fault).toBe(scope);
    }
  });

  it('lists one plan per profile on one key and tags each exit with its profile', async () => {
    const P = fixture('routes', 'webshare-plans.json');
    const r = recorded(P.routes);
    const lists: Record<string, string[]> = {};
    for (const [profile, cfg] of Object.entries<Record<string, unknown>>(P.profiles)) {
      const fields = Object.fromEntries(Object.entries(cfg).filter(([key]) => key !== 'driver'));
      const d = new WebshareProxyProvider(fields, { profile, fetch: r.fetch });
      lists[profile] = (await d.inventory()).map((p) => `${p.profile}/${p.driver}/${p.id}`);
      expect(d.plan).toBe(cfg.planId);
    }
    expect(r.calls.map((c) => new URL(c.url).searchParams.get('plan_id'))).toEqual([P.profiles.webshare_dc.planId, P.profiles.webshare_re.planId]);
    expect(lists).toEqual({
      webshare_dc: ['webshare_dc/webshare/3101', 'webshare_dc/webshare/3102', 'webshare_dc/webshare/9001'],
      webshare_re: ['webshare_re/webshare/4101', 'webshare_re/webshare/4102', 'webshare_re/webshare/9001'],
    });
  });

  it('takes a numeric string for a number field, as an env key gives it', async () => {
    const r = recorded([]);
    const d = new WebshareProxyProvider({ ...W.config, pageSize: '7', timeoutMs: '1500' }, { fetch: r.fetch });
    expect({ pageSize: d.config.pageSize, timeoutMs: d.config.timeoutMs }).toEqual({ pageSize: 7, timeoutMs: 1500 });
  });

  it('refuses a config without an API key', () => {
    expect(() => new WebshareProxyProvider({})).toThrow(/apiKey/);
  });
});
