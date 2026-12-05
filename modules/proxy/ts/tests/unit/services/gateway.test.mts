import { describe, expect, it } from 'vitest';
import { DataImpulseProxyProvider, IpRoyalProxyProvider, type ProbeFetch, proxyConfig, ProxyProfiles, WebshareProxyProvider } from '../../../src/index.mts';
import { fixture, GATEWAY, recorded, recordedProbe, respond } from '../../support/recorded.mts';

const WEBSHARE = fixture('routes', 'webshare.json');

const PROBE = GATEWAY.probe;
const DIAL = GATEWAY.dial;

/** A probe fetch that answers the ipify and the trace URL from the recorded answers. */
function origins(asked: string[]): ProbeFetch {
  const byUrl: Record<string, unknown> = { [PROBE.url]: PROBE.answer, [PROBE.trace]: PROBE.traceAnswer };
  return async (url) => {
    asked.push(url);
    return respond(byUrl[url] as never);
  };
}

/** The boot key of the first profile that fails `check`. */
function bootKey(profiles: Record<string, Record<string, unknown>>): unknown {
  try {
    new ProxyProfiles(proxyConfig.parse({ profiles }).profiles).check('.env');
  } catch (e) {
    return (e as { context?: { key?: unknown } }).context?.key;
  }
  return undefined;
}

const resolving = (answers: string[] | Error) => async (): Promise<string[]> => {
  if (answers instanceof Error) throw answers;
  return answers;
};

describe('probe settings of a gateway profile', () => {
  it('probes each probe URL in order and reads the country of the trace answer', async () => {
    const asked: string[] = [];
    const urls = [PROBE.url, PROBE.trace];
    const d = new IpRoyalProxyProvider({ ...GATEWAY.iproyal, probeUrls: urls }, { probeFetch: origins(asked) });
    const result = await d.probe((await d.lease('session-1', { sticky: true })).proxy);
    expect(result).toEqual({ ok: true, exitIp: PROBE.gatewayExit, country: 'US' });
    expect(asked).toEqual(urls);
  });

  it('gives webshare the probe URLs too', async () => {
    const asked: string[] = [];
    const urls = [PROBE.trace];
    const d = new WebshareProxyProvider({ ...WEBSHARE.config, probeUrls: urls }, { fetch: recorded(WEBSHARE.routes).fetch, probeFetch: origins(asked) });
    await d.probe((await d.lease('session-1', { sticky: true })).proxy);
    expect(asked).toEqual(urls);
  });

  it('fails boot when probeUrl and probeUrls are both set, or with more than three URLs', () => {
    const di = { driver: 'dataimpulse', ...GATEWAY.dataimpulse };
    expect(bootKey({ di: { ...di, probeUrl: PROBE.url, probeUrls: [PROBE.trace] } })).toBe('proxy.profiles.di.probeUrls');
    const four = [0, 1, 2, 3].map((i) => `https://origin${i}.example/`);
    expect(bootKey({ di: { ...di, probeUrls: four } })).toBe('proxy.profiles.di.probeUrls');
  });

  it('maps the TRAFFIC_EXHAUSTED answer of DataImpulse to PROVIDER', async () => {
    const d = new DataImpulseProxyProvider(GATEWAY.dataimpulse, {
      probeFetch: async () => {
        throw new TypeError('fetch failed', { cause: new Error(GATEWAY.faults.trafficExhausted) });
      },
    });
    const result = await d.probe((await d.lease('session-1', { sticky: true })).proxy);
    expect(result).toEqual({ ok: false, fault: 'PROVIDER', reason: 'fault token TRAFFIC_EXHAUSTED', token: 'TRAFFIC_EXHAUSTED' });
  });

  it('reads probeIpv4 from the text of an env key', async () => {
    const d = new IpRoyalProxyProvider({ ...GATEWAY.iproyal, probeIpv4: 'true' }, { probeFetch: async () => respond({ status: 200, body: { ip: '2001:db8::7' } }) });
    const result = await d.probe((await d.lease('session-1', { sticky: true })).proxy);
    expect(result).toEqual({ ok: false, fault: 'SESSION', exitIp: '2001:db8::7', reason: 'exit 2001:db8::7 is not IPv4' });
  });
});

describe('the IPv4 dial address of a gateway lease', () => {
  it('holds the first global address of the gateway with dialIpv4', async () => {
    const d = new DataImpulseProxyProvider({ ...GATEWAY.dataimpulse, dialIpv4: true }, { resolve: resolving(DIAL.answers) });
    const lease = await d.lease('session-1', { sticky: true });
    expect(lease.proxy.host).toBe(DIAL.global);
    expect(lease.proxy.id).toMatch(/^dataimpulse:\d+$/);
  });

  it('holds the gateway host without dialIpv4', async () => {
    const d = new DataImpulseProxyProvider(GATEWAY.dataimpulse, { resolve: resolving(DIAL.answers) });
    expect((await d.lease('session-1', { sticky: true })).proxy.host).toBe('gw.dataimpulse.com');
  });

  it('keeps the dial address of a held lease', async () => {
    const answers = [...DIAL.answers];
    const d = new IpRoyalProxyProvider({ ...GATEWAY.iproyal, dialIpv4: 'true' }, { resolve: async () => [...answers] });
    const first = await d.lease('session-1', { sticky: true });
    answers.unshift('198.51.100.9');
    expect((await d.lease('session-1', { sticky: true })).proxy.host).toBe(first.proxy.host);
    expect((await d.lease('session-2', { sticky: true })).proxy.host).toBe('198.51.100.9');
  });

  it('raises PROVIDER for only non-global addresses and TRANSIENT for no answer', async () => {
    const cases: Array<[string[] | Error, string]> = [
      [DIAL.nonGlobal, 'PROVIDER'],
      [[], 'TRANSIENT'],
      [Object.assign(new Error('getaddrinfo ENOTFOUND geo.iproyal.com'), { code: 'ENOTFOUND' }), 'TRANSIENT'],
    ];
    for (const [answers, scope] of cases) {
      const d = new IpRoyalProxyProvider({ ...GATEWAY.iproyal, dialIpv4: true }, { resolve: resolving(answers) });
      await expect(d.lease('session-1', { sticky: false })).rejects.toMatchObject({ code: 'proxy.gateway.resolve', scope });
    }
  });

  it('fails boot for dialIpv4 with the https scheme', () => {
    expect(bootKey({ ipr: { driver: 'iproyal', ...GATEWAY.iproyal, dialIpv4: true, scheme: 'https' } })).toBe('proxy.profiles.ipr.scheme');
  });
});

const NOW = new Date('2026-11-11T10:00:00Z');
/** The rotating port of the DataImpulse gateway, a config value. */
const ROTATING_PORT = 824;

describe('dataimpulse driver', () => {
  const make = (cfg: Record<string, unknown> = {}) =>
    new DataImpulseProxyProvider({ ...GATEWAY.dataimpulse, ...cfg }, { probeFetch: recordedProbe, now: () => NOW });

  it('a sticky lease takes a sticky port with sessttl and the country in the user name', async () => {
    const lease = await make().lease('session-1', { sticky: true, country: 'us' });
    expect(lease.proxy.fields()).toMatchObject({
      host: 'gw.dataimpulse.com',
      scheme: 'http',
      username: 'di_login__cr.us;sessttl.120',
      password: 'di-secret-pass',
      country: 'US',
    });
    expect(lease.proxy.port).toBeGreaterThanOrEqual(10000);
    expect(lease.proxy.port).toBeLessThanOrEqual(20000);
    expect(lease.proxy.id).toBe(`dataimpulse:${lease.proxy.port}`);
    expect(lease.expiresAt?.getTime()).toBe(NOW.getTime() + 120 * 60_000 - 10_000);
  });

  it('a rotating lease uses the rotating port and no session', async () => {
    const rotating = { scheme: 'socks5', port: ROTATING_PORT };
    const lease = await make(rotating).lease('session-1', { sticky: false });
    expect(lease.proxy.fields()).toMatchObject({ ...rotating, username: 'di_login' });
    expect(lease.expiresAt).toBeUndefined();
  });

  it('gives each identity its own sticky port and throws when every port is held', async () => {
    const d = make({ stickyPorts: { from: 10000, to: 10001 } });
    const a = await d.lease('session-1', { sticky: true });
    const b = await d.lease('session-2', { sticky: true });
    expect(new Set([a.proxy.port, b.proxy.port])).toEqual(new Set([10000, 10001]));
    await expect(d.lease('session-3', { sticky: true })).rejects.toMatchObject({ code: 'proxy.dataimpulse.exhausted', scope: 'TRANSIENT' });
    await d.release(a);
    expect((await d.lease('session-3', { sticky: true })).proxy.port).toBe(a.proxy.port);
  });

  it('refuses a login with "__" and a missing password', () => {
    expect(() => make({ login: 'a__b' })).toThrow();
    expect(() => new DataImpulseProxyProvider({ login: 'x' })).toThrow(/password/);
  });

  it('a refused gateway is a PROVIDER fault', async () => {
    const d = new DataImpulseProxyProvider(GATEWAY.dataimpulse, {
      probeFetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      },
    });
    const lease = await d.lease('session-1', { sticky: true });
    expect(await d.probe(lease.proxy)).toEqual({ ok: false, fault: 'PROVIDER', reason: 'connection refused' });
  });
});

describe('iproyal driver', () => {
  const make = (cfg: Record<string, unknown> = {}) => new IpRoyalProxyProvider({ ...GATEWAY.iproyal, ...cfg }, { probeFetch: recordedProbe });

  it('a sticky lease puts country, session and lifetime in the password', async () => {
    const lease = await make().lease('session-1', { sticky: true, country: 'DE' });
    expect(lease.proxy.host).toBe('geo.iproyal.com');
    expect(lease.proxy.port).toBe(12321);
    expect(lease.proxy.username).toBe('iproyal_user');
    expect(lease.proxy.password).toMatch(/^ipr-secret-pass_country-de_session-[A-Za-z0-9]{8}_lifetime-120m$/);
    expect(lease.proxy.id).toBe(`iproyal:${/_session-([A-Za-z0-9]{8})_/.exec(lease.proxy.password as string)?.[1]}`);
  });

  it('a rotating lease has only the country', async () => {
    expect((await make().lease('session-1', { sticky: false, country: 'us' })).proxy.password).toBe('ipr-secret-pass_country-us');
    expect((await make().lease('session-1', { sticky: false })).proxy.password).toBe('ipr-secret-pass');
  });

  it('refuses a base password with session parameters', () => {
    expect(() => make({ password: 'x_session-abc' })).toThrow(/session parameters/);
  });

  it('a 407 from the gateway is a PROVIDER fault, a timeout is TRANSIENT', async () => {
    const tunnel = Object.assign(new TypeError('fetch failed'), { cause: new Error('Proxy response (407) !== 200 when HTTP Tunneling') });
    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    for (const [err, scope] of [
      [tunnel, 'PROVIDER'],
      [timeout, 'TRANSIENT'],
    ] as const) {
      const d = new IpRoyalProxyProvider(GATEWAY.iproyal, {
        probeFetch: async () => {
          throw err;
        },
      });
      expect((await d.probe((await d.lease('session-1', { sticky: true })).proxy)).fault).toBe(scope);
    }
  });
});
