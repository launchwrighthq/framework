import { describe, expect, it } from 'vitest';
import { acceptedLanguages, buildHonoApp, createLocaleResolver, defaultLocaleResolver, LOCALE_RESOLVER, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

const table = routes((r) => {
  r.group({ name: 'public', locales: 'prefix' }, (g) => {
    g.get('/', ({ ctx }) => `home ${ctx.locale}`);
    g.get('/explore', ({ ctx }) => `explore ${ctx.locale}`);
    g.get('/notes/:id', ({ ctx, input }) => `note ${(input as { id: string }).id} ${ctx.locale}`);
  });
  r.group({ name: 'account', locales: 'none' }, (g) => g.get('/profile', ({ ctx }) => `profile ${ctx.locale}`));
});

async function localeApp() {
  const app = await bootApp();
  app.instance(LOCALE_RESOLVER, createLocaleResolver({ supported: ['en', 'ru', 'pt-BR'] }));
  return buildHonoApp(app, [table]);
}

describe('locales: prefix', () => {
  it('serves each route under the segment of each locale', async () => {
    const hono = await localeApp();
    expect(await (await hono.request('/en')).text()).toBe('home en');
    expect(await (await hono.request('/ru/explore')).text()).toBe('explore ru');
    expect(await (await hono.request('/pt-br/notes/7')).text()).toBe('note 7 pt-BR');
  });

  it('redirects the bare root with 302 to the resolved locale: cookie, then Accept-Language, then the default', async () => {
    const hono = await localeApp();
    const plain = await hono.request('/?ref=x');
    expect(plain.status).toBe(302);
    expect(plain.headers.get('location')).toBe('/en?ref=x');
    expect(plain.headers.get('vary')).toBe('Accept-Language, Cookie');
    const accept = await hono.request('/', { headers: { 'accept-language': 'de;q=0.9, pt;q=0.8, ru;q=0.5' } });
    expect(accept.headers.get('location')).toBe('/pt-br');
    const cookie = await hono.request('/', { headers: { 'accept-language': 'pt', cookie: 'lw_locale=ru' } });
    expect(cookie.headers.get('location')).toBe('/ru');
  });

  it('redirects a wrong case and a trailing slash with 301', async () => {
    const hono = await localeApp();
    const upper = await hono.request('/PT-BR/explore?a=1');
    expect(upper.status).toBe(301);
    expect(upper.headers.get('location')).toBe('/pt-br/explore?a=1');
    const slash = await hono.request('/ru/explore/');
    expect(slash.status).toBe(301);
    expect(slash.headers.get('location')).toBe('/ru/explore');
    const both = await hono.request('/EN/');
    expect(both.headers.get('location')).toBe('/en');
    expect((await hono.request('/profile/')).headers.get('location')).toBe('/profile');
  });

  it('answers 404 for an unknown locale segment and for a path that no route has', async () => {
    const hono = await localeApp();
    expect((await hono.request('/de/explore')).status).toBe(404);
    expect((await hono.request('/xx')).status).toBe(404);
    expect((await hono.request('/ru/missing/')).status).toBe(404);
  });

  it('gives a none group the resolved locale', async () => {
    const hono = await localeApp();
    expect(await (await hono.request('/profile', { headers: { 'accept-language': 'ru-RU' } })).text()).toBe('profile ru');
  });

  it('uses the default resolver with en when no resolver is bound', async () => {
    const app = await bootApp();
    const hono = buildHonoApp(app, [table]);
    expect((await hono.request('/')).headers.get('location')).toBe('/en');
    expect((await hono.request('/ru/explore')).status).toBe(404);
  });
});

describe('createLocaleResolver', () => {
  it('orders Accept-Language by weight and drops q=0', () => {
    expect(acceptedLanguages('en;q=0.1, ru, de;q=0, *')).toEqual(['ru', 'en']);
    expect(acceptedLanguages(null)).toEqual([]);
  });

  it('matches the exact tag, then the language, and falls back to the default', () => {
    const r = createLocaleResolver({ supported: ['en', 'pt-BR'], default: 'en' });
    const req = (h: Record<string, string>) => new Request('http://x/', { headers: h });
    expect(r.resolve(req({ 'accept-language': 'pt-PT' }))).toBe('pt-BR');
    expect(r.resolve(req({ 'accept-language': 'fr' }))).toBe('en');
    expect(r.resolve(req({ cookie: 'lw_locale=%zz' }))).toBe('en');
    expect(r.segment('pt-BR')).toBe('pt-br');
    expect(defaultLocaleResolver.supported).toEqual(['en']);
  });
});
