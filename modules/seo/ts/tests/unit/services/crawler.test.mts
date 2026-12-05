import { createLocaleResolver, LOCALE_RESOLVER, PAGE_RENDERER, routes } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import { CRAWLER_RENDERER, type CrawlerRenderer, crawlerPages, isCrawler } from '../../../src/index.mts';
import { bootSeo, honoOf } from '../../support/app.mts';

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

describe('isCrawler', () => {
  it.each([
    GOOGLEBOT,
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'TelegramBot (like TwitterBot)',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    'WhatsApp/2.23.20.0',
    'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
    'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
    'Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (compatible; Googlebot/2.1)',
  ])('finds the crawler in %s', (ua) => {
    expect(isCrawler(ua)).toBe(true);
  });

  it.each([CHROME, 'Mozilla/5.0 (Linux; Android 9; CUBOT P30) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36', '', null, undefined])(
    'does not find %s',
    (ua) => {
      expect(isCrawler(ua)).toBe(false);
    },
  );
});

const table = routes((r) => {
  r.group({ name: 'public', locales: 'prefix', middleware: [crawlerPages()] }, (g) => {
    g.page('/articles/:slug', 'article');
    g.get('/api/data', () => ({ ok: true }));
  });
});

async function crawlerApp(renderer?: CrawlerRenderer) {
  const app = await bootSeo({}, ['en']);
  app.instance(LOCALE_RESOLVER, createLocaleResolver({ supported: ['en'] }));
  app.instance(PAGE_RENDERER, { render: async (page) => new Response(`spa ${page}`) });
  if (renderer !== undefined) app.instance(CRAWLER_RENDERER, renderer);
  return honoOf(app, [table]);
}

describe('crawlerPages', () => {
  it('gives a crawler the page of the renderer and a person the normal page, both with Vary: User-Agent', async () => {
    const hono = await crawlerApp({
      render: async (route, ctx) => new Response(`card ${route.page} ${ctx.params['slug']} ${ctx.locale}`, { headers: { vary: 'Accept-Encoding' } }),
    });
    const bot = await hono.request('/en/articles/abc', { headers: { 'user-agent': GOOGLEBOT } });
    expect(await bot.text()).toBe('card article abc en');
    expect(bot.headers.get('vary')).toBe('Accept-Encoding, User-Agent');
    const person = await hono.request('/en/articles/abc', { headers: { 'user-agent': CHROME } });
    expect(await person.text()).toBe('spa article');
    expect(person.headers.get('vary')).toBe('User-Agent');
  });

  it('gives the normal page when the renderer returns undefined or no renderer is bound', async () => {
    const skip = await crawlerApp({ render: async () => undefined });
    expect(await (await skip.request('/en/articles/abc', { headers: { 'user-agent': GOOGLEBOT } })).text()).toBe('spa article');
    const none = await crawlerApp();
    expect(await (await none.request('/en/articles/abc', { headers: { 'user-agent': GOOGLEBOT } })).text()).toBe('spa article');
  });

  it('leaves a handler route alone by default', async () => {
    const calls: string[] = [];
    const hono = await crawlerApp({
      render: async (route) => {
        calls.push(route.path);
        return new Response('card');
      },
    });
    const res = await hono.request('/en/api/data', { headers: { 'user-agent': GOOGLEBOT } });
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('vary')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('uses the renderer and the match of its options', async () => {
    const app = await bootSeo({}, ['en']);
    const only = routes((r) =>
      r.get('/feed', () => 'feed', {
        middleware: [crawlerPages({ renderer: { render: async () => new Response('bot feed') }, match: (route) => route.path === '/feed' })],
      }),
    );
    const hono = honoOf(app, [only]);
    expect(await (await hono.request('/feed', { headers: { 'user-agent': GOOGLEBOT } })).text()).toBe('bot feed');
    expect(await (await hono.request('/feed', { headers: { 'user-agent': CHROME } })).text()).toBe('feed');
  });
});
