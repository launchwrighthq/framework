// The small parts of the core: i18n runtime, document helpers, assets, tokens, platform and loaders.
import { buildTokens } from '@launchwrighthq/ui/theme';
import { describe, expect, it } from 'vitest';
import {
  chromeColors,
  createCatalogCache,
  createClientI18n,
  createStore,
  headHtml,
  inlineScript,
  nativeTheme,
  PageSignal,
  platform,
  redirect,
  resetPlatform,
  resolvePage,
  serializeJson,
  setPlatform,
  webPlatform,
} from '../../src/index.mts';
import { assetsFromManifest, pageAssets } from '../../src/services/server.mts';

describe('i18n runtime', () => {
  const catalogs = { en: { common: { hi: 'Hello {name}', only: 'English only' } }, fr: { common: { hi: 'Bonjour {name}' } } } as const;
  const loader = async (locale: string, ns: string) => (catalogs as Record<string, Record<string, Record<string, string>>>)[locale]?.[ns];

  it('carries the server catalogs to the client, with the source fallback', async () => {
    const cache = createCatalogCache({ loader, sourceLocale: 'en', namespaces: ['common'] });
    const { t, payload } = await cache.prepare('fr', []);
    expect(t('common.hi', { name: 'Ana' })).toBe('Bonjour Ana');
    expect(payload).toEqual({ locale: 'fr', sourceLocale: 'en', catalogs: { fr: catalogs.fr, en: catalogs.en } });
    const client = createClientI18n(JSON.parse(serializeJson(payload)));
    expect(client.t('common.hi', { name: 'Ana' })).toBe('Bonjour Ana');
    expect(client.t('common.only')).toBe('English only');
  });

  it('gives the key back without catalogs', () => {
    expect(createClientI18n(undefined).t('common.hi')).toBe('common.hi');
  });
});

describe('document helpers', () => {
  it('escapes head values and refuses a bad attribute name', () => {
    expect(headHtml({ title: 'A <b> & "c"', canonical: 'https://x.test/?a=1&b=2', noindex: true, links: [{ rel: 'icon', href: '/i.svg' }] })).toBe(
      '<title>A &lt;b&gt; &amp; &quot;c&quot;</title><meta property="og:title" content="A &lt;b&gt; &amp; &quot;c&quot;"><meta property="og:url" content="https://x.test/?a=1&amp;b=2"><meta name="robots" content="noindex"><link rel="canonical" href="https://x.test/?a=1&amp;b=2"><link rel="icon" href="/i.svg">',
    );
    expect(() => headHtml({ meta: [{ 'on load': 'x' }] })).toThrow(expect.objectContaining({ code: 'client.head.attribute' }));
  });

  it('refuses an inline script that would end its element', () => {
    expect(inlineScript('a()', 'n"1')).toBe('<script nonce="n&quot;1">a()</script>');
    expect(() => inlineScript('x="</script>"')).toThrow(expect.objectContaining({ code: 'client.script.unsafe' }));
  });

  it('reads the assets of an entry from the Vite manifest', () => {
    const manifest = {
      'src/entry-client.tsx': { file: 'assets/entry-a1.js', isEntry: true, css: ['assets/entry-b2.css'], imports: ['_core.js'] },
      '_core.js': { file: 'assets/core-c3.js', css: ['assets/core-d4.css'], imports: ['_dep.js'] },
      '_dep.js': { file: 'assets/dep-e5.js' },
    };
    expect(assetsFromManifest(manifest, 'src/entry-client.tsx')).toEqual({
      scripts: ['/assets/entry-a1.js'],
      styles: ['/assets/entry-b2.css', '/assets/core-d4.css'],
      preloads: ['/assets/core-c3.js', '/assets/dep-e5.js'],
    });
    expect(() => assetsFromManifest(manifest, 'src/missing.tsx')).toThrow(expect.objectContaining({ code: 'client.assets.entry' }));
  });

  it('caps the preloads of a page and leaves out a URL that the template names', () => {
    const manifest = {
      'index.html': { file: 'assets/entry-a1.js', isEntry: true, css: ['assets/entry-b2.css'], imports: ['_core.js'] },
      '_core.js': { file: 'assets/core-c3.js' },
      'src/pages/home.page.tsx': { file: 'assets/home-d4.js', css: ['assets/home-e5.css'], imports: ['_card.js'] },
      '_card.js': { file: 'assets/card-f6.js' },
    };
    expect(pageAssets(manifest, { pageKey: 'src/pages/home.page.tsx', base: '/', maxPreloads: 2, template: '<script type="module" src="/assets/entry-a1.js"></script>' })).toEqual({
      scripts: [],
      styles: ['/assets/entry-b2.css', '/assets/home-e5.css'],
      preloads: ['/assets/home-d4.js', '/assets/card-f6.js'],
    });
  });
});

describe('tokens', () => {
  it('gives a React Native theme and the Telegram chrome colours from one token set', () => {
    const tokens = buildTokens({ seed: '#6750a4', variant: 'TonalSpot' });
    const native = nativeTheme(tokens);
    expect(native.light.onPrimary).toBe(tokens.light['on-primary']);
    expect(native.dark.surfaceContainerHigh).toBe(tokens.dark['surface-container-high']);
    expect(chromeColors(tokens)).toEqual({
      light: { header: tokens.light.surface, background: tokens.light.background },
      dark: { header: tokens.dark.surface, background: tokens.dark.background },
    });
  });
});

describe('platform seam', () => {
  it('defaults to the web platform and takes another one', () => {
    expect(platform()).toBe(webPlatform);
    const native = { ...webPlatform, name: 'native' as const, isHost: () => true };
    setPlatform(native);
    expect(platform().name).toBe('native');
    resetPlatform();
    expect(platform()).toBe(webPlatform);
    expect(webPlatform.onBack(() => undefined)()).toBeUndefined();
  });
});

describe('pages and stores', () => {
  it('resolves a lazy page and names the known pages for an unknown one', async () => {
    const pages = { home: async () => ({ default: 'Home' }), about: { default: 'About' } };
    expect((await resolvePage(pages, 'home')).default).toBe('Home');
    await expect(resolvePage(pages, 'nope')).rejects.toMatchObject({ code: 'client.page.unknown', message: expect.stringContaining('home, about') });
    expect(() => redirect('/x', 307)).toThrow(PageSignal);
  });

  it('notifies subscribers until they unsubscribe', () => {
    const store = createStore(1);
    const seen: number[] = [];
    const off = store.subscribe((v) => seen.push(v));
    store.set(2);
    off();
    store.set(3);
    expect(seen).toEqual([2]);
    expect(store.get()).toBe(3);
  });
});
