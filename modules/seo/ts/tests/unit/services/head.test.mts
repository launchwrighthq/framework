import { i18nProvider } from '@launchwrighthq/i18n/server';
import { createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { linkTags, type LocaleSet, renderLinkTags, SEO, seoProvider } from '../../../src/index.mts';
import { bootSeo, projectTable, quiet } from '../../support/app.mts';

const locales: LocaleSet = {
  supported: ['en', 'pt-BR'],
  defaultLocale: 'en',
  segment: (l) => l.toLowerCase(),
};

const route = (id: string) => {
  const found = projectTable.routes.find((r) => r.id === id);
  if (found === undefined) throw new Error(`no route ${id}`);
  return found;
};

describe('linkTags', () => {
  it('gives a prefixed page a canonical link, one alternate per locale and x-default', () => {
    const tags = linkTags({ route: route('article'), locale: 'pt-BR', url: 'https://x.test/pt-br/articles/abc?ref=1' }, locales);
    expect(tags).toEqual([
      { rel: 'canonical', href: 'https://x.test/pt-br/articles/abc' },
      { rel: 'alternate', hreflang: 'en', href: 'https://x.test/en/articles/abc' },
      { rel: 'alternate', hreflang: 'pt-BR', href: 'https://x.test/pt-br/articles/abc' },
      { rel: 'alternate', hreflang: 'x-default', href: 'https://x.test/en/articles/abc' },
    ]);
  });

  it('writes the home page without a trailing slash and takes the canonical segment from the locale', () => {
    const tags = linkTags({ route: route('home'), locale: 'pt-BR', url: new URL('https://x.test/PT-BR/') }, locales);
    expect(tags[0]).toEqual({ rel: 'canonical', href: 'https://x.test/pt-br' });
    expect(tags.at(-1)).toEqual({ rel: 'alternate', hreflang: 'x-default', href: 'https://x.test/en' });
  });

  it('gives a page outside a prefix group only a canonical link', () => {
    expect(linkTags({ route: route('terms'), locale: 'en', url: 'https://x.test/terms/?a=1' }, locales)).toEqual([
      { rel: 'canonical', href: 'https://x.test/terms' },
    ]);
  });

  it('finds a string route by id or by path in the route table', () => {
    const byId = linkTags({ route: 'discover', routeTable: projectTable, locale: 'en', url: 'https://x.test/en/discover' }, locales);
    const byPath = linkTags({ route: '/discover', routeTable: [projectTable], locale: 'en', url: 'https://x.test/en/discover' }, locales);
    expect(byId).toEqual(byPath);
    expect(byId).toHaveLength(4);
    expect(() => linkTags({ route: 'nope', routeTable: projectTable, locale: 'en', url: 'https://x.test/' }, locales)).toThrow(
      expect.objectContaining({ code: 'seo.route.unknown' }),
    );
  });

  it('refuses a locale that is not supported', () => {
    expect(() => linkTags({ route: route('home'), locale: 'de', url: 'https://x.test/de' }, locales)).toThrow(
      expect.objectContaining({ code: 'seo.locale.unknown' }),
    );
  });

  it('uses the origin it is given', () => {
    const [canonical] = linkTags({ route: route('discover'), locale: 'en', url: 'http://internal:8080/en/discover', origin: 'https://site.test' }, locales);
    expect(canonical?.href).toBe('https://site.test/en/discover');
  });
});

describe('renderLinkTags', () => {
  it('writes link elements with escaped attributes', () => {
    expect(
      renderLinkTags([
        { rel: 'canonical', href: 'https://x.test/a?b=1&c="2"' },
        { rel: 'alternate', hreflang: 'en', href: 'https://x.test/en' },
      ]),
    ).toBe('<link rel="canonical" href="https://x.test/a?b=1&amp;c=&quot;2&quot;"><link rel="alternate" hreflang="en" href="https://x.test/en">');
  });
});

describe('SEO.headTags', () => {
  it('uses the i18n segment rule and config seo.baseUrl', async () => {
    const app = await bootSeo({ baseUrl: 'https://site.test' }, ['en-US', 'ru-RU', 'zh-CN', 'zh-TW']);
    const tags = app.get(SEO).headTags({ route: 'article', locale: 'zh-TW', url: 'http://localhost/zh-tw/articles/a%20b' });
    expect(tags.map((t) => `${t.hreflang ?? t.rel} ${t.href}`)).toEqual([
      'canonical https://site.test/zh-tw/articles/a%20b',
      'en-US https://site.test/en/articles/a%20b',
      'ru-RU https://site.test/ru/articles/a%20b',
      'zh-CN https://site.test/zh-cn/articles/a%20b',
      'zh-TW https://site.test/zh-tw/articles/a%20b',
      'x-default https://site.test/en/articles/a%20b',
    ]);
  });

  it('strips any segment that the i18n rule accepts, such as a full tag or a legacy segment', async () => {
    const app = await bootSeo();
    const [canonical] = app.get(SEO).headTags({ route: 'discover', locale: 'ru-RU', url: 'https://x.test/ru-RU/discover' });
    expect(canonical?.href).toBe('https://x.test/ru/discover');
    const legacy = createApp({
      providers: [i18nProvider, seoProvider],
      config: { i18n: { locales: ['en-US', 'zh-CN', 'zh-TW'], legacy: { zh: 'zh-TW' } } },
      logger: quiet,
    });
    await legacy.boot();
    const tags = legacy.get(SEO).headTags({ route: projectTable.routes[1]!, locale: 'zh-TW', url: 'https://x.test/zh/discover' });
    expect(tags[0]?.href).toBe('https://x.test/zh-tw/discover');
  });
});
