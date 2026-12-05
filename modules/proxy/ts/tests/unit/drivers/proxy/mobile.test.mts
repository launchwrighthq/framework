import { describe, expect, it } from 'vitest';
import { MobileProxyProvider } from '../../../../src/index.mts';
import { fixture, recorded } from '../../../support/recorded.mts';

const M = fixture('routes', 'mobile.json');
const STATUS_1 = 'http://mobile-proxy.test:8080/status?id=mobile%3Amodem-1';
const PICK_1 = 'http://mobile-proxy.test:8080/pick?identity=session-1&sticky=1';

function driver() {
  const r = recorded(M.routes);
  return { d: new MobileProxyProvider(M.config, { fetch: r.fetch }), r };
}

describe('mobile driver (control API)', () => {
  it('GET /pick sends the identity and the bearer token', async () => {
    const { d, r } = driver();
    const lease = await d.lease('session-1', { sticky: true });
    expect(lease.proxy.fields()).toMatchObject({ id: 'mobile:modem-1', profile: 'mobile', driver: 'mobile', host: '192.0.2.5', port: M.routes[0].body.port, exitIp: '203.0.113.50' });
    expect(r.calls[0]).toMatchObject({ method: 'GET', url: PICK_1, headers: { authorization: `Bearer ${M.config.token}` } });
  });

  it('POST /rotate sends the proxy id', async () => {
    const { d, r } = driver();
    const lease = await d.lease('session-1', { sticky: true });
    const next = await d.rotate(lease);
    expect(r.calls.at(-1)).toMatchObject({ method: 'POST', url: 'http://mobile-proxy.test:8080/rotate', body: { id: 'mobile:modem-1' } });
    expect(next.proxy.exitIp).toBe('203.0.113.51');
  });

  it('GET /status maps up, rotating and down', async () => {
    const { d, r } = driver();
    const one = (await d.lease('session-1', { sticky: true })).proxy;
    const two = (await d.lease('session-2', { sticky: true })).proxy;
    expect(await d.probe(one)).toEqual({ ok: true, exitIp: '203.0.113.50' });
    expect(await d.probe(two)).toMatchObject({ ok: false, fault: 'TRANSIENT' });
    r.override('GET', STATUS_1, M.errors.down);
    expect(await d.probe(one)).toMatchObject({ ok: false, fault: 'PROVIDER' });
  });

  it('a refused daemon and a refused token are PROVIDER; no modem is TRANSIENT', async () => {
    const refused = new MobileProxyProvider(M.config, {
      fetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      },
    });
    await expect(refused.lease('session-1', { sticky: true })).rejects.toMatchObject({ code: 'proxy.mobile.request', scope: 'PROVIDER' });
    const { d, r } = driver();
    r.override('GET', PICK_1, M.errors.unauthorized);
    await expect(d.lease('session-1', { sticky: true })).rejects.toMatchObject({ scope: 'PROVIDER' });
    r.override('GET', PICK_1, M.errors.none);
    await expect(d.lease('session-1', { sticky: true })).rejects.toMatchObject({ scope: 'TRANSIENT' });
    const probe = await refused.probe((await driver().d.lease('session-1', { sticky: true })).proxy);
    expect(probe).toMatchObject({ ok: false, fault: 'PROVIDER' });
  });

  it('an endpoint of an unknown shape is a TRANSIENT fault', async () => {
    const { d, r } = driver();
    r.override('GET', PICK_1, { status: 200, body: { id: 'x' } });
    await expect(d.lease('session-1', { sticky: true })).rejects.toMatchObject({ code: 'proxy.mobile.invalid', scope: 'TRANSIENT' });
  });
});
