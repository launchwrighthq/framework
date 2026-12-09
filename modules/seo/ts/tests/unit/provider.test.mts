import { routes } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { defineSitemapSource, jsonLdScript, organization, SEO, SEO_ROUTE_TABLES, seoProvider, seoRoutes, SITEMAPS } from '../../src/index.mts';
import { honoOf, quiet } from '../support/app.mts';

async function bootError(config: Record<string, unknown>, withI18n = true): Promise<BootError> {
  // createApp checks the provider list and the config sections; boot() checks the rest.
  const start = async (): Promise<void> => {
    const app = createApp({ providers: withI18n ? [i18nProvider, seoProvider] : [seoProvider], config, env: 'local', logger: quiet });
    await app.boot();
  };
  const err = await start().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('seoProvider', () => {
  it('binds SEO, SITEMAPS and an empty SEO_ROUTE_TABLES with the i18n locales', async () => {
    const app = createApp({ providers: [i18nProvider, seoProvider], config: { i18n: { locales: ['en-US', 'pt-BR'] } }, logger: quiet });
    await app.boot();
    expect(app.get(SEO).locales.supported).toEqual(['en-US', 'pt-BR']);
    expect(app.get(SEO).locales.segment('pt-BR')).toBe('pt');
    expect(app.get(SEO_ROUTE_TABLES)).toEqual([]);
    expect(app.get(SITEMAPS).sources()).toEqual([]);
  });

  it('fails boot with BootError that names a bad seo.baseUrl', async () => {
    const err = await bootError({ i18n: { locales: ['en'] }, seo: { baseUrl: 'https://x.test/' } });
    expect(err.context).toMatchObject({ module: 'seo', key: 'seo.baseUrl' });
    expect(err.message).toContain('seo.baseUrl');
  });

  it('fails boot with BootError that names a robots value with a line break', async () => {
    const err = await bootError({ i18n: { locales: ['en'] }, seo: { robots: { rules: [{ userAgent: '*', disallow: ['/a\nb'] }] } } });
    expect(err.context).toMatchObject({ module: 'seo', key: 'seo.robots.rules.0.disallow.0' });
  });

  it('fails boot with BootError that names seo.sitemap.maxUrls above 50,000', async () => {
    const err = await bootError({ i18n: { locales: ['en'] }, seo: { sitemap: { maxUrls: 50_001 } } });
    expect(err.context).toMatchObject({ key: 'seo.sitemap.maxUrls' });
  });

  it('fails boot without the i18n module, and without the required i18n.locales key', async () => {
    const missing = await bootError({}, false);
    expect(missing.message).toContain('i18n');
    const noLocales = await bootError({});
    expect(noLocales.context).toMatchObject({ key: 'i18n.locales' });
  });

  it('has stable route ids that the project can turn off', () => {
    expect(seoRoutes.module).toBe('seo');
    expect(seoRoutes.routes.map((r) => `${r.method} ${r.path} ${r.id}`)).toEqual([
      'GET /robots.txt robots',
      'GET /sitemap.xml sitemap.index',
      'GET /:file{sitemap-[a-z0-9-]+\\.xml} sitemap.file',
    ]);
  });
});

describe('the README example', () => {
  it('serves the head tags and the sitemap of the example', async () => {
    const table = routes((r) => {
      r.group({ name: 'public', locales: 'prefix', ssr: true }, (g) => {
        g.page('/', 'home', { id: 'home' });
        g.page('/articles/:slug', 'article', { id: 'article' });
      });
    });

    const app = createApp({
      providers: [i18nProvider, seoProvider],
      config: { i18n: { locales: ['en-US', 'pt-BR'] }, seo: { baseUrl: 'https://example.com' } },
      logger: quiet,
    });
    await app.boot();
    app.instance(SEO_ROUTE_TABLES, [table]);
    app.get(SITEMAPS).register(defineSitemapSource({ id: 'article', entries: async () => [{ path: '/articles/abc', lastmod: '2026-11-01' }] }));
    const hono = honoOf(app, [table, seoRoutes]);

    const tags = app.get(SEO).headTags({ route: 'article', locale: 'pt-BR', url: 'https://example.com/pt/articles/abc' });
    expect(tags[0]).toEqual({ rel: 'canonical', href: 'https://example.com/pt/articles/abc' });
    expect(tags.at(-1)).toEqual({ rel: 'alternate', hreflang: 'x-default', href: 'https://example.com/en/articles/abc' });
    expect(jsonLdScript(organization({ name: 'Example', url: 'https://example.com/' }))).toContain('"@type":"Organization"');

    const xml = await (await hono.request('http://localhost/sitemap-pt.xml')).text();
    expect(xml).toContain('<loc>https://example.com/pt</loc>');
    expect(xml).toContain('<loc>https://example.com/pt/articles/abc</loc><lastmod>2026-11-01</lastmod>');
  });
});
