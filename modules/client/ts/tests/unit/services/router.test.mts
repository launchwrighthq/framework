// The UI-free steps of the client router: route matching with locale segments, the load step of a
// navigation, the head writer and the scroll memory.
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { createClientI18n, type ClientRoute, notFound, redirect } from '../../../src/index.mts';
import { applyHead, createScrollMemory, loadView, matchPath, matchRoute, pathBelow, routable, type ViewSource } from '../../../src/services/router.mts';

const ROUTES: ClientRoute[] = [
  { path: '/', page: 'home', locales: 'prefix' },
  { path: '/articles/:id', page: 'article', locales: 'prefix' },
  { path: '/legal/:doc?', page: 'legal', locales: 'none' },
  { path: '/files/*', page: 'files', locales: 'none' },
  { path: '/n/:num{[0-9]+}', page: 'number', locales: 'none' },
];
const SEGMENTS = { en: 'en', 'pt-BR': 'pt-br' };

describe('matchRoute', () => {
  it('matches a prefix route under the segment of each locale', () => {
    expect(matchRoute(ROUTES, SEGMENTS, '/pt-br/articles/42')).toEqual({ route: ROUTES[1], params: { id: '42' }, locale: 'pt-BR' });
    expect(matchRoute(ROUTES, SEGMENTS, '/en')).toEqual({ route: ROUTES[0], params: {}, locale: 'en' });
  });

  it('refuses a prefix route without a locale segment', () => {
    expect(matchRoute(ROUTES, SEGMENTS, '/articles/42')).toBeUndefined();
    expect(matchRoute(ROUTES, SEGMENTS, '/de/articles/42')).toBeUndefined();
  });

  it('matches a route without locales with no locale', () => {
    expect(matchRoute(ROUTES, SEGMENTS, '/legal')).toEqual({ route: ROUTES[2], params: {} });
    expect(matchRoute(ROUTES, SEGMENTS, '/legal/terms')).toEqual({ route: ROUTES[2], params: { doc: 'terms' } });
  });
});

describe('matchPath', () => {
  it('decodes parameters and reads a wildcard and a pattern', () => {
    expect(matchPath('/articles/:id', '/articles/a%20b')).toEqual({ id: 'a b' });
    expect(matchPath('/files/*', '/files/a/b.txt')).toEqual({ '*': 'a/b.txt' });
    expect(matchPath('/n/:num{[0-9]+}', '/n/12')).toEqual({ num: '12' });
    expect(matchPath('/n/:num{[0-9]+}', '/n/ab')).toBeUndefined();
  });
});

describe('pathBelow', () => {
  it('gives the path below a Mini App mount', () => {
    expect(pathBelow('/tg/', '/tg/articles/1')).toBe('/articles/1');
    expect(pathBelow('/tg/', '/tg')).toBe('/');
    expect(pathBelow('/', '/articles/1')).toBe('/articles/1');
  });
});

function source(pages: ViewSource<unknown>['pages']): ViewSource<unknown> {
  return { routes: ROUTES, segments: SEGMENTS, base: '/', pages, api: { name: 'browser api' }, i18n: createClientI18n(undefined, { locale: 'en' }), locale: 'en', mini: false };
}

describe('loadView', () => {
  it('runs load with the browser API and the route parameters', async () => {
    const load = vi.fn(({ params }: { params: Record<string, string> }) => ({ id: params.id }));
    const head = vi.fn(({ data }: { data: { id: string } }) => ({ title: `Article ${data.id}` }));
    const outcome = await loadView(source({ article: async () => ({ default: 'Article', load, head }) }), new URL('http://x/en/articles/9?tab=comments'));
    expect(outcome).toMatchObject({ kind: 'view', view: { key: '/en/articles/9?tab=comments', page: 'article', content: 'page', props: { data: { id: '9' }, query: { tab: 'comments' } }, head: { title: 'Article 9' } } });
    expect(load.mock.calls[0]?.[0]).toMatchObject({ api: { name: 'browser api' }, locale: 'en', mini: false });
  });

  it('gives a redirect, the 404 view and a document request', async () => {
    const pages = { article: { default: 'S', load: () => redirect('/en') }, legal: { default: 'L', load: () => notFound() } };
    expect(await loadView(source(pages), new URL('http://x/en/articles/1'))).toEqual({ kind: 'redirect', location: '/en' });
    expect(await loadView(source(pages), new URL('http://x/legal'))).toMatchObject({ kind: 'view', view: { content: 'not-found', status: 404 } });
    // Another locale and a path outside the route table load the document.
    expect(await loadView(source(pages), new URL('http://x/pt-br/articles/1'))).toEqual({ kind: 'document' });
    expect(await loadView(source(pages), new URL('http://x/admin'))).toEqual({ kind: 'document' });
    expect(routable(source(pages), new URL('http://x/en/articles/1'))).toBe(true);
    expect(routable(source(pages), new URL('http://x/pt-br/articles/1'))).toBe(false);
  });

  it('gives the error view for a failed load', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const outcome = await loadView(source({ legal: { default: 'L', load: () => Promise.reject(new Error('down')) } }), new URL('http://x/legal'));
    expect(outcome).toMatchObject({ kind: 'view', view: { content: 'error', status: 500 } });
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });
});

describe('applyHead', () => {
  it('replaces the tags of the same key and drops the tags of the last navigation', () => {
    const doc = new JSDOM('<head><title>Old</title><meta name="description" content="old"><link rel="stylesheet" href="/a.css"></head>').window.document;
    applyHead(doc, { title: 'First', description: 'first', meta: [{ name: 'keywords', content: 'a' }] });
    applyHead(doc, { title: 'Second', canonical: 'https://x/second' });
    expect(doc.title).toBe('Second');
    expect(doc.querySelectorAll('meta[name="description"]')).toHaveLength(0);
    expect(doc.querySelector('meta[name="keywords"]')).toBeNull();
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://x/second');
    expect(doc.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe('https://x/second');
    // A stylesheet of the app stays.
    expect(doc.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe('/a.css');
  });
});

describe('createScrollMemory', () => {
  it('scrolls to the top on a push and to the saved position on back', () => {
    const win = new JSDOM('', { url: 'http://x/' }).window;
    const scrollTo = vi.fn();
    Object.assign(win, { scrollTo });
    Object.defineProperty(win, 'scrollY', { value: 250, configurable: true, writable: true });
    const memory = createScrollMemory(win as unknown as Window, '/');
    memory.leave();
    memory.arrive('/discover');
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    win.dispatchEvent(new win.PopStateEvent('popstate'));
    memory.arrive('/');
    expect(scrollTo).toHaveBeenLastCalledWith(0, 250);
    memory.dispose();
  });
});
