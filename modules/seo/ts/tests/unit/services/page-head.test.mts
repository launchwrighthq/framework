import { cacheProvider } from '@launchwrighthq/cache';
import { PAGE_HEAD, type PageHeadSource, type RequestContext, type RouteEntry, routes } from '@launchwrighthq/http';
import { MESSAGES } from '@launchwrighthq/i18n';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp } from '@launchwrighthq/kernel';
import { OG_TEMPLATES, RENDERER, rendererProvider } from '@launchwrighthq/renderer';
import { storageProvider } from '@launchwrighthq/storage';
import { describe, expect, it } from 'vitest';
import { SEO, SEO_ROUTE_TABLES, seoPageHead, seoProvider } from '../../../src/index.mts';
import { bootSeo, LOCALES, projectTable, quiet } from '../../support/app.mts';

/** The parts of a request context that the page head reads. */
function contextOf(route: RouteEntry, locale: string, url: string): RequestContext {
  return { route, locale, url: new URL(url) } as unknown as RequestContext;
}

const discover = projectTable.routes.find((r) => r.id === 'discover')!;

describe('seoPageHead', () => {
  it('gives the canonical, the hreflang alternates and the page meta of a page route', async () => {
    const app = await bootSeo();
    app.get(MESSAGES).add('en-US', 'seo', { discover: { title: 'Discover' } });
    app.get(MESSAGES).add('ru-RU', 'seo', { discover: { title: 'Обзор', description: 'Новые статьи' } });
    const head = await seoPageHead(app.get(SEO))({ page: 'discover', ctx: contextOf(discover, 'ru-RU', 'https://x.test/ru/discover?ref=1'), data: {} });
    expect(head).toEqual({
      title: 'Обзор',
      description: 'Новые статьи',
      canonical: 'https://x.test/ru/discover',
      meta: [
        { property: 'og:title', content: 'Обзор' },
        { property: 'og:description', content: 'Новые статьи' },
        { property: 'og:url', content: 'https://x.test/ru/discover' },
        { property: 'og:locale', content: 'ru_RU' },
      ],
      links: [
        { rel: 'alternate', hreflang: 'en-US', href: 'https://x.test/en/discover' },
        { rel: 'alternate', hreflang: 'ru-RU', href: 'https://x.test/ru/discover' },
        { rel: 'alternate', hreflang: 'zh-CN', href: 'https://x.test/zh-cn/discover' },
        { rel: 'alternate', hreflang: 'zh-TW', href: 'https://x.test/zh-tw/discover' },
        { rel: 'alternate', hreflang: 'x-default', href: 'https://x.test/en/discover' },
      ],
    });
  });

  it('adds the og:image tags of the route group with the page data', async () => {
    const news = routes((r) => {
      r.group({ name: 'news', locales: 'prefix', og: { template: 'og.page', props: (d: { title: string }) => ({ title: d.title }) } }, (g) => g.page('/news/:slug', 'news-post', { id: 'news-post' }));
    });
    const app = createApp({
      providers: [i18nProvider, storageProvider, cacheProvider, rendererProvider, seoProvider],
      config: { i18n: { locales: LOCALES }, storage: { default: 'fake' } },
      logger: quiet,
    });
    await app.boot();
    app.get(RENDERER).register(...OG_TEMPLATES);
    app.instance(SEO_ROUTE_TABLES, [news]);
    const head = await seoPageHead(app.get(SEO))({ page: 'news-post', ctx: contextOf(news.routes[0]!, 'en-US', 'https://x.test/en/news/launch'), data: { title: 'Launch' } });
    const image = head.meta?.find((m) => m.property === 'og:image')?.content;
    expect(image).toMatch(/^https:\/\/x\.test\/og\/og\.page\/[0-9a-f]{64}\.png$/);
    expect(head.meta?.find((m) => m.name === 'twitter:image')?.content).toBe(image);
  });

  it('gives the robots of the route when the project has no seo catalog', async () => {
    const app = await bootSeo();
    const profile = projectTable.routes.find((r) => r.path === '/profile')!;
    const head = await seoPageHead(app.get(SEO))({ page: 'profile', ctx: contextOf(profile, 'en-US', 'https://x.test/profile'), data: {} });
    expect([head.title, head.meta]).toEqual([
      undefined,
      [
        { name: 'robots', content: 'noindex, nofollow' },
        { property: 'og:url', content: 'https://x.test/profile' },
        { property: 'og:locale', content: 'en_US' },
      ],
    ]);
  });

  it('gives no tags to a request with no matched route', async () => {
    const app = await bootSeo();
    const ctx = { locale: 'en-US', url: new URL('https://x.test/nope') } as unknown as RequestContext;
    expect(await seoPageHead(app.get(SEO))({ page: 'nope', ctx, data: {} })).toEqual({});
  });
});

describe('seoProvider PAGE_HEAD', () => {
  it('binds PAGE_HEAD at boot', async () => {
    const app = await bootSeo();
    expect(typeof app.get(PAGE_HEAD)).toBe('function');
  });

  it('keeps a PAGE_HEAD that the project bound before boot', async () => {
    const own: PageHeadSource = async () => ({ title: 'own' });
    const app: App = createApp({ providers: [i18nProvider, seoProvider], config: { i18n: { locales: LOCALES } }, logger: quiet });
    app.instance(PAGE_HEAD, own);
    await app.boot();
    expect(app.get(PAGE_HEAD)).toBe(own);
  });
});
