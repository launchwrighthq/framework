import { MESSAGES } from '@launchwrighthq/i18n';
import { describe, expect, it } from 'vitest';
import { headManifest, metaTags, SEO, upsertHead } from '../../../src/index.mts';
import { bootSeo, projectTable } from '../../support/app.mts';

async function app() {
  const a = await bootSeo();
  const messages = a.get(MESSAGES);
  messages.add('en-US', 'seo', { discover: { title: 'Discover on {brand}', description: 'New articles every day.' }, terms: { title: 'Terms' }, profile: { title: 'Profile' } });
  messages.add('ru-RU', 'seo', { discover: { title: 'Обзор {brand}' } });
  return a;
}

describe('SEO.pageMeta', () => {
  it('reads the title and description of the route from the seo namespace in the locale', async () => {
    const seo = (await app()).get(SEO);
    expect(await seo.pageMeta({ route: 'discover', locale: 'ru-RU', values: { brand: 'Acme' } })).toEqual({ title: 'Обзор Acme', description: 'New articles every day.' });
  });

  it('gives noindex, nofollow to a page behind auth or a permission', async () => {
    const seo = (await app()).get(SEO);
    expect(await seo.pageMeta({ route: '/profile', locale: 'en-US' })).toEqual({ title: 'Profile', robots: 'noindex, nofollow' });
    expect(await seo.pageMeta({ route: 'drafts', locale: 'en-US' })).toEqual({ robots: 'noindex, nofollow' });
  });
});

describe('metaTags', () => {
  it('writes description, robots, og:title, og:description, og:url and og:locale', () => {
    expect(metaTags({ title: 'T', description: 'D', robots: 'noindex' }, { url: 'https://example.com/en-us/x', locale: 'en-US' })).toEqual([
      { name: 'description', content: 'D' },
      { name: 'robots', content: 'noindex' },
      { property: 'og:title', content: 'T' },
      { property: 'og:description', content: 'D' },
      { property: 'og:url', content: 'https://example.com/en-us/x' },
      { property: 'og:locale', content: 'en_US' },
    ]);
  });
});

describe('upsertHead', () => {
  it('replaces the title and the tags of a static shell and removes a second copy', () => {
    const shell =
      '<html lang="en"><head><title>App</title><meta name="description" content="old"><meta name="description" content="older"><link rel="canonical" href="https://old.test/"></head><body></body></html>';
    const out = upsertHead(shell, {
      lang: 'ru-RU',
      title: 'Обзор <Acme>',
      meta: [{ name: 'description', content: 'New "articles"' }, { property: 'og:title', content: 'Обзор' }],
      links: [{ rel: 'canonical', href: 'https://example.com/ru-ru/discover' }],
    });
    expect(out).toBe(
      '<html lang="ru-RU"><head><title>Обзор &lt;Acme&gt;</title><meta name="description" content="New &quot;articles&quot;"><link rel="canonical" href="https://example.com/ru-ru/discover"><meta property="og:title" content="Обзор"></head><body></body></html>',
    );
  });
});

describe('headManifest', () => {
  it('gives the page meta of each page without a parameter by path and locale for the edge app', async () => {
    const a = await app();
    await a.get(MESSAGES).loadNamespace('ru-RU', 'seo');
    const manifest = headManifest({ routes: projectTable, locales: a.get(SEO).locales, messages: a.get(MESSAGES), values: { brand: 'Acme' } });
    expect(manifest['/discover']?.['en-US']).toEqual({ title: 'Discover on Acme', description: 'New articles every day.' });
    expect(manifest['/discover']?.['ru-RU']).toEqual({ title: 'Обзор Acme', description: 'New articles every day.' });
    expect(manifest['/terms']).toEqual({ 'en-US': { title: 'Terms' } });
    expect(manifest['/articles/:slug']).toBeUndefined();
  });
});
