import { describe, expect, it } from 'vitest';
import { demoPayload, demoRoutes } from '../../../../src/demo/services/payload.mts';

const FACTS = { now: 1_765_000_000_000, timeZone: 'UTC', viewport: 'phone' as const };
const BASE = '/framework/examples/client/app/';
const ROUTES = demoRoutes([
  { path: '/', page: 'home', locales: 'prefix' },
  { path: '/discover', page: 'discover', locales: 'prefix', ssr: true },
  { path: '/notes/:id', page: 'note', locales: 'none' },
]);

describe('demoRoutes', () => {
  it('drops the locale segment and the server render of each route', () => {
    expect(ROUTES).toEqual([
      { path: '/', page: 'home', locales: 'none' },
      { path: '/discover', page: 'discover', locales: 'none' },
      { path: '/notes/:id', page: 'note', locales: 'none' },
    ]);
  });
});

describe('demoPayload', () => {
  it('names the page of a URL below the base path with no server markup', () => {
    const payload = demoPayload({ routes: ROUTES, base: BASE, url: new URL(`https://x.test${BASE}notes/7?tab=a`), locale: 'en', facts: FACTS });
    expect(payload).toEqual({
      page: 'note',
      ssr: false,
      data: undefined,
      locale: 'en',
      params: { id: '7' },
      query: { tab: 'a' },
      path: `${BASE}notes/7`,
      facts: FACTS,
      routes: ROUTES,
      segments: {},
      base: BASE,
      content: 'page',
    });
  });

  it('matches the base path itself to the root route', () => {
    expect(demoPayload({ routes: ROUTES, base: BASE, url: new URL(`https://x.test${BASE}`), locale: 'en', facts: FACTS })?.page).toBe('home');
  });

  it('gives no payload for a path of no route', () => {
    expect(demoPayload({ routes: ROUTES, base: BASE, url: new URL(`https://x.test${BASE}nowhere/deep`), locale: 'en', facts: FACTS })).toBeUndefined();
  });
});
