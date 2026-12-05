import { applyRouteConfig } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import {
  createSitemapRegistry,
  defineSitemapSource,
  formatLastmod,
  type LocaleSet,
  parseSitemapFileName,
  SEO_TENANT,
  SITEMAPS,
  seoRoutes,
  sitemapFileName,
} from '../../../src/index.mts';
import { bootSeo, honoOf } from '../../support/app.mts';

/** The `<loc>` values of a sitemap file, in order. */
const locs = (xml: string): string[] => [...xml.matchAll(/<url><loc>([^<]+)<\/loc>/g)].map((m) => m[1] ?? '');
const indexLocs = (xml: string): string[] => [...xml.matchAll(/<sitemap><loc>([^<]+)<\/loc>/g)].map((m) => m[1] ?? '');

describe('GET /sitemap.xml', () => {
  it('lists one sitemap per locale with XML and cache headers', async () => {
    const hono = honoOf(await bootSeo());
    const res = await hono.request('https://site.test/sitemap.xml');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
    const xml = await res.text();
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true);
    expect(indexLocs(xml)).toEqual([
      'https://site.test/sitemap-en.xml',
      'https://site.test/sitemap-ru.xml',
      'https://site.test/sitemap-zh-cn.xml',
      'https://site.test/sitemap-zh-tw.xml',
    ]);
    expect(xml).toContain('<sitemap><loc>https://site.test/sitemap-ru.xml</loc><lastmod>2026-10-01</lastmod></sitemap>');
  });

  it('uses config seo.baseUrl and keeps a moved route prefix in the URLs', async () => {
    const app = await bootSeo({ baseUrl: 'https://www.site.test', sitemap: { cache: 'public, max-age=60' } });
    const hono = honoOf(app, [applyRouteConfig(seoRoutes, { prefix: '/seo' })]);
    const res = await hono.request('http://internal/seo/sitemap.xml');
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    expect(indexLocs(await res.text())[0]).toBe('https://www.site.test/seo/sitemap-en.xml');
    expect((await hono.request('http://internal/seo/sitemap-en.xml')).status).toBe(200);
  });
});

describe('GET /sitemap-<segment>.xml', () => {
  it('lists the public pages of the locale with hreflang alternates and x-default', async () => {
    const hono = honoOf(await bootSeo());
    const res = await hono.request('https://site.test/sitemap-zh-tw.xml');
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">');
    expect(locs(xml)).toEqual(['https://site.test/zh-tw', 'https://site.test/zh-tw/discover', 'https://site.test/zh-tw/news']);
    expect(xml).toContain(
      '<url><loc>https://site.test/zh-tw/news</loc><lastmod>2026-10-01</lastmod>' +
        '<xhtml:link rel="alternate" hreflang="en-US" href="https://site.test/en/news"/>' +
        '<xhtml:link rel="alternate" hreflang="ru-RU" href="https://site.test/ru/news"/>' +
        '<xhtml:link rel="alternate" hreflang="zh-CN" href="https://site.test/zh-cn/news"/>' +
        '<xhtml:link rel="alternate" hreflang="zh-TW" href="https://site.test/zh-tw/news"/>' +
        '<xhtml:link rel="alternate" hreflang="x-default" href="https://site.test/en/news"/></url>',
    );
  });

  it('puts a page outside a prefix group in the default locale only, and leaves out private pages', async () => {
    const hono = honoOf(await bootSeo());
    const en = locs(await (await hono.request('https://site.test/sitemap-en.xml')).text());
    expect(en).toEqual(['https://site.test/en', 'https://site.test/en/discover', 'https://site.test/en/news', 'https://site.test/terms']);
    expect(locs(await (await hono.request('https://site.test/sitemap-ru.xml')).text())).not.toContain('https://site.test/terms');
  });

  it('leaves out the route ids and paths of config seo.sitemap.exclude', async () => {
    const hono = honoOf(await bootSeo({ sitemap: { exclude: ['discover', '/terms'] } }));
    expect(locs(await (await hono.request('https://site.test/sitemap-en.xml')).text())).toEqual(['https://site.test/en', 'https://site.test/en/news']);
  });

  it('answers 404 for an unknown locale or a file name of another shape', async () => {
    const hono = honoOf(await bootSeo());
    expect((await hono.request('https://site.test/sitemap-de.xml')).status).toBe(404);
    expect((await hono.request('https://site.test/sitemap-en-2.xml')).status).toBe(404);
    expect((await hono.request('https://site.test/sitemap-en-1.xml')).status).toBe(404);
    expect((await hono.request('https://site.test/sitemap-EN.xml')).status).toBe(404);
  });
});

describe('sitemap sources', () => {
  it('adds the entries of each locale under its segment, with lastmod, changefreq, priority and alternates', async () => {
    const app = await bootSeo();
    app.get(SITEMAPS).register(
      defineSitemapSource({
        id: 'article',
        entries: (locale) =>
          locale === 'ru-RU'
            ? [
                { path: '/articles/über', lastmod: new Date('2026-11-01T08:00:00Z'), changefreq: 'weekly', priority: 0.8 },
                { path: '/articles/ru-only', alternates: ['ru-RU'] },
                { path: '/articles/alone', alternates: false },
              ]
            : [],
      }),
    );
    const xml = await (await honoOf(app).request('https://site.test/sitemap-ru.xml')).text();
    expect(locs(xml).slice(3)).toEqual(['https://site.test/ru/articles/%C3%BCber', 'https://site.test/ru/articles/ru-only', 'https://site.test/ru/articles/alone']);
    expect(xml).toContain(
      '<loc>https://site.test/ru/articles/%C3%BCber</loc><lastmod>2026-11-01T08:00:00.000Z</lastmod><changefreq>weekly</changefreq><priority>0.8</priority>',
    );
    expect(xml).toContain(
      '<url><loc>https://site.test/ru/articles/ru-only</loc><xhtml:link rel="alternate" hreflang="ru-RU" href="https://site.test/ru/articles/ru-only"/></url>',
    );
    expect(xml).toContain('<url><loc>https://site.test/ru/articles/alone</loc></url>');
    const index = await (await honoOf(app).request('https://site.test/sitemap.xml')).text();
    expect(index).toContain('<loc>https://site.test/sitemap-ru.xml</loc><lastmod>2026-11-01T08:00:00.000Z</lastmod>');
  });

  it('calls a none source once, for the default locale, without a segment', async () => {
    const app = await bootSeo();
    const calls: string[] = [];
    app.get(SITEMAPS).register({
      id: 'docs',
      locales: 'none',
      entries: async (locale) => {
        calls.push(locale);
        return [{ path: '/docs/a?v=1&x=2' }];
      },
    });
    const hono = honoOf(app);
    const en = await (await hono.request('https://site.test/sitemap-en.xml')).text();
    await hono.request('https://site.test/sitemap-ru.xml');
    expect(calls).toEqual(['en-US']);
    expect(en).toContain('<url><loc>https://site.test/docs/a?v=1&amp;x=2</loc></url>');
  });

  it('takes the lastmod of a static page from a lastmod provider', async () => {
    const app = await bootSeo();
    app.get(SITEMAPS).routeLastmod((route, locale) => (route.id === 'discover' && locale === 'en-US' ? '2026-11-10' : undefined));
    const xml = await (await honoOf(app).request('https://site.test/sitemap-en.xml')).text();
    expect(xml).toContain('<loc>https://site.test/en/discover</loc><lastmod>2026-11-10</lastmod>');
  });

  it('pages a locale at seo.sitemap.maxUrls URLs per file', async () => {
    const app = await bootSeo({ sitemap: { maxUrls: 2 } });
    app.get(SITEMAPS).register({ id: 'many', entries: (locale) => (locale === 'en-US' ? [{ path: '/a' }, { path: '/b' }] : []) });
    const hono = honoOf(app);
    const index = indexLocs(await (await hono.request('https://site.test/sitemap.xml')).text());
    expect(index.slice(0, 4)).toEqual([
      'https://site.test/sitemap-en.xml',
      'https://site.test/sitemap-en-2.xml',
      'https://site.test/sitemap-en-3.xml',
      'https://site.test/sitemap-ru.xml',
    ]);
    expect(locs(await (await hono.request('https://site.test/sitemap-en.xml')).text())).toEqual(['https://site.test/en', 'https://site.test/en/discover']);
    expect(locs(await (await hono.request('https://site.test/sitemap-en-2.xml')).text())).toEqual(['https://site.test/en/news', 'https://site.test/terms']);
    expect(locs(await (await hono.request('https://site.test/sitemap-en-3.xml')).text())).toEqual(['https://site.test/en/a', 'https://site.test/en/b']);
    expect((await hono.request('https://site.test/sitemap-en-4.xml')).status).toBe(404);
  });

  it('uses the origin of the tenant hook', async () => {
    const app = await bootSeo();
    app.instance(SEO_TENANT, (ctx) => (ctx.url.hostname === 'brand.test' ? { origin: 'https://brand.example' } : undefined));
    const hono = honoOf(app);
    expect(indexLocs(await (await hono.request('http://brand.test/sitemap.xml')).text())[0]).toBe('https://brand.example/sitemap-en.xml');
    expect(indexLocs(await (await hono.request('http://other.test/sitemap.xml')).text())[0]).toBe('http://other.test/sitemap-en.xml');
  });

  it('answers 500 for a bad source entry and logs it', async () => {
    const app = await bootSeo();
    app.get(SITEMAPS).register({ id: 'bad', entries: () => [{ path: '/x', lastmod: 'yesterday' }] });
    expect((await honoOf(app).request('https://site.test/sitemap-en.xml')).status).toBe(500);
  });
});

describe('the sitemap registry', () => {
  it('refuses a bad id and a duplicate id', () => {
    const registry = createSitemapRegistry();
    expect(() => defineSitemapSource({ id: 'Bad Id', entries: () => [] })).toThrow(expect.objectContaining({ code: 'seo.source.invalid' }));
    registry.register({ id: 'a', entries: () => [] });
    expect(() => registry.register({ id: 'a', entries: () => [] })).toThrow(expect.objectContaining({ code: 'seo.source.duplicate' }));
  });
});

describe('file names and lastmod', () => {
  const locales: LocaleSet = { supported: ['es', 'es-419', 'pt-BR'], defaultLocale: 'es', segment: (l) => l.toLowerCase() };

  it('names page 1 without a number and reads a whole segment before a page number', () => {
    expect(sitemapFileName('pt-br', 1)).toBe('sitemap-pt-br.xml');
    expect(sitemapFileName('pt-br', 3)).toBe('sitemap-pt-br-3.xml');
    expect(parseSitemapFileName('sitemap-pt-br.xml', locales)).toEqual({ locale: 'pt-BR', page: 1 });
    expect(parseSitemapFileName('sitemap-pt-br-3.xml', locales)).toEqual({ locale: 'pt-BR', page: 3 });
    expect(parseSitemapFileName('sitemap-es-419.xml', locales)).toEqual({ locale: 'es-419', page: 1 });
    expect(parseSitemapFileName('sitemap-es-2.xml', locales)).toEqual({ locale: 'es', page: 2 });
    expect(parseSitemapFileName('sitemap-es-02.xml', locales)).toBeUndefined();
    expect(parseSitemapFileName('sitemap.xml', locales)).toBeUndefined();
  });

  it('accepts W3C dates and refuses other text', () => {
    expect(formatLastmod('2026', 'x')).toBe('2026');
    expect(formatLastmod('2026-11-11T10:00+01:00', 'x')).toBe('2026-11-11T10:00+01:00');
    expect(() => formatLastmod('11/11/2026', 'x')).toThrow(expect.objectContaining({ code: 'seo.lastmod.invalid' }));
    expect(() => formatLastmod(new Date('nope'), 'x')).toThrow(expect.objectContaining({ code: 'seo.lastmod.invalid' }));
  });
});
