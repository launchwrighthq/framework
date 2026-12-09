import { cacheProvider } from '@launchwrighthq/cache';
import { routes } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { OG_TEMPLATES, pngSize, RENDERER, rendererProvider, rendererRoutes } from '@launchwrighthq/renderer';
import { storageProvider } from '@launchwrighthq/storage';
import { describe, expect, it } from 'vitest';
import { createOgRegistry, type MetaTag, ogImageTags, renderMetaTags, SEO, SEO_OG, SEO_OG_IMAGES, SEO_ROUTE_TABLES, seoProvider } from '../../../src/index.mts';
import { bootSeo, honoOf, LOCALES, projectTable, quiet } from '../../support/app.mts';

const blog = routes((r) => {
  r.group({ name: 'blog', locales: 'prefix' }, (g) => {
    g.page('/blog/:slug', 'post', { id: 'post' });
    g.group({ name: 'series' }, (s) => s.page('/blog/series/:slug', 'series-post', { id: 'series-post' }));
    g.pages([{ path: '/blog/about', page: 'about', og: { template: 'og.page', props: () => ({ title: 'About' }) } }]);
  });
  r.group({ name: 'legal', locales: 'none' }, (g) => g.page('/privacy', 'privacy', { id: 'privacy' }));
});

// The og option in the http group options, with no SEO_OG registration.
const news = routes((r) => {
  r.group({ name: 'news', locales: 'prefix', og: { template: 'og.article', props: (d: { title: string }) => ({ title: d.title, site: 'x.test' }), alt: (d: { title: string }) => d.title } }, (g) => {
    g.page('/news/:slug', 'news-post', { id: 'news-post' });
    g.group({ name: 'live', og: { template: 'og.page', props: (d: { title: string }) => ({ title: d.title }) } }, (l) => l.page('/news/live/:id', 'live', { id: 'news-live' }));
  });
});

const route = (id: string) => [...blog.routes, ...news.routes].find((r) => r.id === id || r.path === id)!;

async function bootWithRenderer(renderer: Record<string, unknown> = {}, seo: Record<string, unknown> = {}): Promise<App> {
  const app = createApp({
    providers: [i18nProvider, storageProvider, cacheProvider, rendererProvider, seoProvider],
    config: { i18n: { locales: LOCALES }, seo, storage: { default: 'fake' }, renderer },
    logger: quiet,
  });
  await app.boot();
  app.get(RENDERER).register(...OG_TEMPLATES);
  app.instance(SEO_ROUTE_TABLES, [projectTable, blog, news]);
  app.get(SEO_OG).group('blog', { template: 'og.article', props: (d: { title: string }) => ({ title: d.title, site: 'x.test' }), alt: (d: { title: string }) => d.title });
  return app;
}

const content = (tags: MetaTag[], key: string): string | undefined => tags.find((t) => ('property' in t ? t.property : t.name) === key)?.content;

describe('og option registry', () => {
  it('takes the pages() data first, then the route id, then the groups from the innermost', () => {
    const og = createOgRegistry();
    const outer = { template: 'og.page', props: () => ({}) };
    const inner = { template: 'og.stats', props: () => ({}) };
    const own = { template: 'og.quote', props: () => ({}) };
    og.group('blog', outer).group('blog.series', inner);
    expect(og.find(route('post'))?.template).toBe('og.page');
    expect(og.find(route('series-post'))?.template).toBe('og.stats');
    og.route('post', own);
    expect(og.find(route('post'))?.template).toBe('og.quote');
    expect(og.find(route('/blog/about'))?.template).toBe('og.page');
    expect(og.find(route('privacy'))).toBeUndefined();
    expect(() => og.group('x', { template: 'og.page' } as never)).toThrow(expect.objectContaining({ code: 'seo.og.invalid' }));
  });

  it('takes og of the http group options after the route id and before the group names', () => {
    const og = createOgRegistry();
    expect(og.find(route('news-post'))?.template).toBe('og.article');
    expect(og.find(route('news-live'))?.template).toBe('og.page');
    og.group('news', { template: 'og.stats', props: () => ({}) });
    expect(og.find(route('news-post'))?.template).toBe('og.article');
    og.route('news-post', { template: 'og.quote', props: () => ({}) });
    expect(og.find(route('news-post'))?.template).toBe('og.quote');
    const bad = routes((r) => r.group({ name: 'bad', og: { template: 'og.page' } as never }, (g) => g.page('/bad', 'bad')));
    expect(() => og.find(bad.routes[0]!)).toThrow(expect.objectContaining({ code: 'seo.og.invalid' }));
  });

  it('writes og:image, its type and size, the Twitter card and the alt text, escaped', () => {
    const tags = ogImageTags({ url: 'https://x.test/og/a.png?x=1&y="2"', width: 1200, height: 630, alt: 'A & B' });
    expect(renderMetaTags(tags)).toBe(
      '<meta property="og:image" content="https://x.test/og/a.png?x=1&amp;y=&quot;2&quot;">' +
        '<meta property="og:image:type" content="image/png">' +
        '<meta property="og:image:width" content="1200">' +
        '<meta property="og:image:height" content="630">' +
        '<meta property="og:image:alt" content="A &amp; B">' +
        '<meta name="twitter:card" content="summary_large_image">' +
        '<meta name="twitter:image" content="https://x.test/og/a.png?x=1&amp;y=&quot;2&quot;">' +
        '<meta name="twitter:image:alt" content="A &amp; B">',
    );
  });
});

describe('SEO.ogTags', () => {
  it('gives the immutable hashed renderer URL of the route group template, and the crawler gets the image', async () => {
    const app = await bootWithRenderer();
    const seo = app.get(SEO);
    const tags = await seo.ogTags({ route: 'post', locale: 'ru-RU', data: { title: 'Привет' }, url: 'https://x.test/ru-ru/blog/a' });
    const image = content(tags, 'og:image') as string;
    expect(image).toMatch(/^https:\/\/x\.test\/og\/og\.article\/[0-9a-f]{64}\.png$/);
    expect(content(tags, 'twitter:image')).toBe(image);
    expect(content(tags, 'twitter:card')).toBe('summary_large_image');
    expect([content(tags, 'og:image:width'), content(tags, 'og:image:height'), content(tags, 'og:image:alt')]).toEqual(['1200', '630', 'Привет']);
    const again = await seo.ogTags({ route: 'post', locale: 'ru-RU', data: { title: 'Привет' }, url: 'https://x.test/ru-ru/blog/b' });
    expect(content(again, 'og:image')).toBe(image);
    const other = await seo.ogTags({ route: 'post', locale: 'en-US', data: { title: 'Привет' }, url: 'https://x.test/en-us/blog/a' });
    expect(content(other, 'og:image')).not.toBe(image);
    const res = await honoOf(app, [rendererRoutes()]).request(new URL(image).pathname);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(pngSize(new Uint8Array(await res.arrayBuffer()))).toEqual({ width: 1200, height: 630 });
  });

  it('keeps an absolute renderer URL, takes the size of a wide template, and gives no tag without an option', async () => {
    const app = await bootWithRenderer({ baseUrl: 'https://cdn.x.test' });
    app.get(SEO_OG).route('series-post', { template: 'og.page.wide', props: (d: { title: string }) => ({ title: d.title }), format: 'webp' });
    const tags = await app.get(SEO).ogTags({ route: 'series-post', locale: 'en-US', data: { title: 'Wide' } });
    expect(content(tags, 'og:image')).toMatch(/^https:\/\/cdn\.x\.test\/og\/og\.page\.wide\/[0-9a-f]{64}\.webp$/);
    expect([content(tags, 'og:image:type'), content(tags, 'og:image:width'), content(tags, 'og:image:height')]).toEqual(['image/webp', '1600', '900']);
    expect(await app.get(SEO).ogTags({ route: 'privacy', locale: 'en-US', data: {} })).toEqual([]);
  });

  it('fails with seo.og.origin for a path URL without an origin, and passes the renderer props errors through', async () => {
    const app = await bootWithRenderer();
    await expect(app.get(SEO).ogTags({ route: 'post', locale: 'en-US', data: { title: 'A' } })).rejects.toMatchObject({ code: 'seo.og.origin' });
    await expect(app.get(SEO).ogTags({ route: 'post', locale: 'en-US', data: { title: '' }, url: 'https://x.test/' })).rejects.toMatchObject({ code: 'renderer.props.invalid' });
    const withBase = await bootWithRenderer({}, { baseUrl: 'https://x.test' });
    expect(content(await withBase.get(SEO).ogTags({ route: 'post', locale: 'en-US', data: { title: 'A' } }), 'og:image')).toMatch(/^https:\/\/x\.test\/og\//);
  });

  it('writes the tags of a route group that carries og in its http group options', async () => {
    const app = await bootWithRenderer();
    const tags = await app.get(SEO).ogTags({ route: 'news-post', locale: 'en-US', data: { title: 'Launch' }, url: 'https://x.test/en-us/news/launch' });
    expect(content(tags, 'og:image')).toMatch(/^https:\/\/x\.test\/og\/og\.article\/[0-9a-f]{64}\.png$/);
    expect(content(tags, 'twitter:image')).toBe(content(tags, 'og:image'));
    expect(content(tags, 'og:image:alt')).toBe('Launch');
    const live = await app.get(SEO).ogTags({ route: 'news-live', locale: 'en-US', data: { title: 'Now' }, url: 'https://x.test/' });
    expect(content(live, 'og:image')).toMatch(/\/og\/og\.page\//);
  });

  it('binds SEO_OG_IMAGES to RENDERER at boot when the renderer provider runs', async () => {
    const app = await bootWithRenderer();
    expect(app.get(SEO_OG_IMAGES)).toBe(app.get(RENDERER));
  });

  it('keeps a SEO_OG_IMAGES that a provider bound before seo boots', async () => {
    const own = { url: async () => 'https://img.test/a.png', template: () => ({ size: { width: 10, height: 20 } }) };
    const ownImages = provider({ name: 'own-images', register: (a) => a.instance(SEO_OG_IMAGES, own) });
    const app = createApp({
      providers: [i18nProvider, storageProvider, cacheProvider, rendererProvider, ownImages, seoProvider],
      config: { i18n: { locales: LOCALES }, storage: { default: 'fake' } },
      logger: quiet,
    });
    await app.boot();
    expect(app.get(SEO_OG_IMAGES)).toBe(own);
  });

  it('binds no SEO_OG_IMAGES without the renderer provider', async () => {
    const app = await bootSeo();
    expect(app.has(SEO_OG_IMAGES)).toBe(false);
  });

  it('fails with seo.og.renderer when a route has an option and SEO_OG_IMAGES is not bound', async () => {
    const app = await bootSeo();
    app.instance(SEO_ROUTE_TABLES, [projectTable, blog]);
    app.get(SEO_OG).group('blog', { template: 'og.article', props: () => ({ title: 'A' }) });
    await expect(app.get(SEO).ogTags({ route: 'post', locale: 'en-US', data: {}, url: 'https://x.test/' })).rejects.toMatchObject({ code: 'seo.og.renderer' });
    expect(await app.get(SEO).ogTags({ route: 'terms', locale: 'en-US', data: {} })).toEqual([]);
  });
});
