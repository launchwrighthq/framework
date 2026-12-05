import { describe, expect, it } from 'vitest';
import { hasParams, parityTargets, type PageRoute, routesOfApp, underBase } from '../../../../src/ssr/services/targets.mts';

const routes: PageRoute[] = [
  { path: '/', page: 'home' },
  { path: '/items/:id', page: 'item' },
  { path: '/tags/:tag', page: 'tag' },
  { path: '/later', page: 'later' },
];

describe('parityTargets', () => {
  it('visits a route with no parameters at its own path', () => {
    expect(parityTargets(routes.slice(0, 1), {}, { appSsr: true })).toEqual([{ page: 'home', route: '/', status: 'visit', urls: ['/'] }]);
  });

  it('visits the examples of the page of a route with parameters', () => {
    const [item] = parityTargets(routes.slice(1, 2), { item: { examples: ['/items/1', '/items/2'] } }, { appSsr: true });
    expect(item).toEqual({ page: 'item', route: '/items/:id', status: 'visit', urls: ['/items/1', '/items/2'] });
  });

  it('lists a route with parameters and no examples as skipped', () => {
    expect(parityTargets(routes.slice(2, 3), { tag: {} }, { appSsr: true })).toEqual([{ page: 'tag', route: '/tags/:tag', status: 'skipped', urls: [] }]);
  });

  it('lists a page with ssr false as client-rendered', () => {
    expect(parityTargets(routes.slice(3), { later: { ssr: false } }, { appSsr: true })[0]?.status).toBe('client-rendered');
  });

  it('lets the page switch win over the group switch and the group over the app', () => {
    const grouped: PageRoute[] = [
      { path: '/a', page: 'a', ssr: false },
      { path: '/b', page: 'b', ssr: false },
      { path: '/c', page: 'c', ssr: true },
      { path: '/d', page: 'd' },
    ];
    const statuses = parityTargets(grouped, { a: { ssr: true } }, { appSsr: false }).map((t) => t.status);
    expect(statuses).toEqual(['visit', 'client-rendered', 'visit', 'client-rendered']);
  });

  it('puts each URL of a Mini App run below the mount', () => {
    const targets = parityTargets(routes.slice(0, 2), { item: { examples: ['/items/1'] } }, { appSsr: true, base: '/tg/' });
    expect(targets.flatMap((t) => t.urls)).toEqual(['/tg/', '/tg/items/1']);
  });
});

describe('routesOfApp', () => {
  it('keeps the routes of the app and the routes with no app for the default app', () => {
    const mixed: PageRoute[] = [
      { path: '/', page: 'home' },
      { path: '/admin', page: 'admin', app: 'console' },
      { path: '/x', page: 'x', app: 'client' },
    ];
    expect(routesOfApp(mixed, 'client', { isDefault: true }).map((r) => r.page)).toEqual(['home', 'x']);
    expect(routesOfApp(mixed, 'console', { isDefault: false }).map((r) => r.page)).toEqual(['admin']);
  });
});

describe('hasParams', () => {
  it('finds a named segment and a wildcard segment', () => {
    expect([hasParams('/items/:id'), hasParams('/files/*'), hasParams('/about')]).toEqual([true, true, false]);
  });
});

describe('parityTargets locales', () => {
  it('puts the default locale segment before a prefix route and its examples', () => {
    const prefixed: PageRoute[] = [
      { path: '/', page: 'home', locales: 'prefix' },
      { path: '/items/:id', page: 'item', locales: 'prefix' },
      { path: '/profile', page: 'profile', locales: 'none' },
    ];
    const urls = parityTargets(prefixed, { item: { examples: ['/items/1'] } }, { appSsr: true, localeSegment: 'en' }).map((t) => t.urls);
    expect(urls).toEqual([['/en'], ['/en/items/1'], ['/profile']]);
  });
});

describe('underBase', () => {
  it('joins a path below a mount with one slash', () => {
    expect([underBase('/', '/a'), underBase('/tg/', '/'), underBase('/tg', '/a/b')]).toEqual(['/a', '/tg/', '/tg/a/b']);
  });
});
