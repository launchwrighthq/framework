import { describe, expect, it } from 'vitest';
import { clientConfig, type Continuation, createDeepLinks, decodeStartParam, type DeepLinkHost, encodeStartParam, isSameOriginPath } from '../../../src/index.mts';

function host(route = '/') {
  const visits: string[] = [];
  let current = route;
  const h: DeepLinkHost = {
    currentRoute: () => current,
    navigate: (r) => {
      visits.push(r);
      current = r;
    },
    whenSettled: () => Promise.resolve(),
  };
  return { h, visits };
}

describe('createDeepLinks', () => {
  it('opens the route once and runs the action once on its runner', async () => {
    const links = createDeepLinks();
    const { h, visits } = host();
    links.installHost(h);
    const ran: unknown[] = [];
    links.registerArrival('open-order', (action) => ran.push(action));
    await links.run({ route: '/orders/7', action: { kind: 'open-order', id: '7' } });
    expect(visits).toEqual(['/orders/7']);
    expect(ran).toEqual([{ kind: 'open-order', id: '7' }]);
  });

  it('gives the action to a runner that registers after the arrival', async () => {
    const links = createDeepLinks();
    links.installHost(host().h);
    await links.run({ route: '/orders/7', action: { kind: 'open-order' } });
    const ran: string[] = [];
    links.registerArrival('open-order', (action) => ran.push(action.kind));
    expect(ran).toEqual(['open-order']);
  });

  it('waits for the host and runs only the newest of two continuations', async () => {
    const links = createDeepLinks();
    const ran: string[] = [];
    links.registerArrival('a', () => ran.push('a'));
    links.registerArrival('b', () => ran.push('b'));
    const first = links.run({ route: '/x', action: { kind: 'a' } });
    const second = links.run({ route: '/y', action: { kind: 'b' } });
    const { h, visits } = host();
    links.installHost(h);
    await Promise.all([first, second]);
    expect(visits).toEqual(['/y']);
    expect(ran).toEqual(['b']);
  });

  it('refuses a route over config key client.deepLinks.routeMax', async () => {
    const { routeMax } = clientConfig.parse({ deepLinks: { routeMax: 8 } }).deepLinks;
    await expect(createDeepLinks({ routeMax }).run({ route: '/orders/700' })).rejects.toMatchObject({ code: 'client.deeplink.route' });
    expect(isSameOriginPath('/orders/700', routeMax)).toBe(false);
    expect(isSameOriginPath('/orders')).toBe(true);
  });

  it('refuses a route of another origin with client.deeplink.route', async () => {
    await expect(createDeepLinks().run({ route: '//evil.test/x' })).rejects.toMatchObject({ code: 'client.deeplink.route' });
  });
});

describe('isSameOriginPath', () => {
  it.each([
    ['/orders/7?tab=a', true],
    ['//evil.test', false],
    ['/\\evil.test', false],
    ['https://evil.test/', false],
    ['/a b', false],
    ['', false],
  ])('gives %s the answer %s', (route, ok) => {
    expect(isSameOriginPath(route)).toBe(ok);
  });
});

describe('start parameters', () => {
  it('encode a continuation and decode it back', () => {
    const c: Continuation = { route: '/o/7', action: { kind: 'pay' } };
    const param = encodeStartParam(c);
    expect(param).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(decodeStartParam(param)).toEqual(c);
  });

  it('refuse a continuation longer than 64 characters with client.deeplink.too_long', () => {
    expect(() => encodeStartParam({ route: `/${'a'.repeat(80)}` })).toThrow(expect.objectContaining({ code: 'client.deeplink.too_long' }));
  });

  it('decode a foreign or broken value to undefined', () => {
    expect(decodeStartParam('ref_42')).toBeUndefined();
    expect(decodeStartParam(encodeStartParam({ route: '/x' }).slice(0, 5))).toBeUndefined();
    expect(decodeStartParam(btoa(JSON.stringify({ route: '//evil.test' })).replace(/=+$/, ''))).toBeUndefined();
  });
});
