// The edge app parts in Node, and the committed segment file against the i18n module.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLocaleRegistry, createSegmentRule, renderStandaloneSegments } from '@launchwrighthq/i18n';
import { canonicalLocalePath, canonicalPath, createEdgeApp, escapeHtml, headTags, injectHead, isCrawler, robotsTxt, signUrl } from '../../../src/app/index.mts';
import * as segments from '../../support/app/i18n.segments.mjs';
import { APP_DIR, SIZING } from '../../support/providers.mts';

describe('the segment file of the fixture app', () => {
  it('is the output of lw i18n segments for its locales', () => {
    const registry = createLocaleRegistry();
    const rule = createSegmentRule({ locales: ['en-US', 'ru-RU', 'ar-SA', 'zh-CN', 'zh-TW'], legacy: { zh: 'zh-TW' } });
    const text = renderStandaloneSegments({ rule, defaultLocale: 'en-US', dir: (l) => registry.dir(l) });
    expect(readFileSync(join(APP_DIR, 'i18n.segments.mjs'), 'utf8')).toBe(text);
  });
});

describe('canonicalLocalePath', () => {
  it('fixes the case, legacy and full-tag segments and a trailing slash, and leaves other paths', () => {
    expect(canonicalLocalePath(segments, '/RU/a/')).toBe('/ru/a');
    expect(canonicalLocalePath(segments, '/zh')).toBe('/zh-tw');
    expect(canonicalLocalePath(segments, '/ZH-CN/a')).toBe('/zh-cn/a');
    expect(canonicalLocalePath(segments, '/en-us')).toBe('/en');
    expect(canonicalLocalePath(segments, '/ru//')).toBe('/ru');
    expect(canonicalLocalePath(segments, '/ru/a')).toBeUndefined();
    expect(canonicalLocalePath(segments, '/api/x/')).toBeUndefined();
    expect(canonicalLocalePath(segments, '/')).toBeUndefined();
  });
});

describe('head injection', () => {
  it('uses the default locale for a path without a locale segment and escapes values', () => {
    const data = headTags(segments, { pages: { '/a': { 'en-US': { title: 'A <b> & "c"' } } } }, new URL('https://x.test/a'));
    expect(data.lang).toBe('en-US');
    expect(data.tags[0]).toBe('<link rel="canonical" href="https://x.test/en/a">');
    const html = injectHead('<html><head></head><body></body></html>', data);
    expect(html).toContain('<title>A &lt;b&gt; &amp; &quot;c&quot;</title>');
    expect(html.startsWith('<html lang="en-US" dir="ltr">')).toBe(true);
    expect(escapeHtml('"<&>')).toBe('&quot;&lt;&amp;&gt;');
  });

  it('leaves a page without </head> as it is apart from the html tag', () => {
    expect(injectHead('<p>x</p>', { tags: ['<link>'], lang: 'en-US', dir: 'ltr' })).toBe('<p>x</p>');
  });
});

describe('robots and crawlers', () => {
  it('gives an absolute sitemap URL as it is, and none when false', () => {
    expect(robotsTxt({ default: { sitemap: 'https://s.test/map.xml' } }, new URL('https://x.test/robots.txt'))).toBe('User-agent: *\nAllow: /\n\nSitemap: https://s.test/map.xml\n');
    expect(robotsTxt({ default: { sitemap: false } }, new URL('https://x.test/robots.txt'))).toBe('User-agent: *\nAllow: /\n');
  });

  it('knows the crawlers and the link unfurlers', () => {
    for (const ua of ['Googlebot/2.1', 'WhatsApp/2.23.20.0 A', 'facebookexternalhit/1.1', 'Claude-User']) expect([ua, isCrawler(ua)]).toEqual([ua, true]);
    expect(isCrawler('Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0')).toBe(false);
    expect(isCrawler(null)).toBe(false);
  });
});

describe('createEdgeApp in Node', () => {
  it('proxies to an origin URL with the method, the body and the forwarded host', async () => {
    const seen: Request[] = [];
    const app = createEdgeApp({
      sizing: SIZING,
      origin: 'https://origin.example.test/',
      fetch: async (input) => {
        seen.push(input as Request);
        return new Response('ok');
      },
      logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } },
    });
    const res = await app.fetch(new Request('https://example.test/api/x?y=1', { method: 'POST', body: 'payload', headers: { 'content-type': 'text/plain' } }));
    expect(await res.text()).toBe('ok');
    const req = seen[0];
    expect(req?.url).toBe('https://origin.example.test/api/x?y=1');
    expect(req?.method).toBe('POST');
    expect(req?.headers.get('x-forwarded-host')).toBe('example.test');
    expect(await req?.text()).toBe('payload');
  });

  it('falls back to the original image and logs when the resize throws', async () => {
    const warnings: string[] = [];
    let calls = 0;
    const app = createEdgeApp({
      sizing: SIZING,
      origin: async () => new Response('origin'),
      images: { widths: [320], source: 'https://media.example.test', mode: 'cloudflare' },
      fetch: async () => {
        calls += 1;
        if (calls === 1) throw new Error('resize down');
        return new Response('original', { headers: { 'content-type': 'image/png' } });
      },
      logger: { debug: () => undefined, info: () => undefined, warn: (m) => void warnings.push(m), error: () => undefined, child() { return this; } },
    });
    const res = await app.fetch(new Request('https://example.test/i/w320/a.png'));
    expect(res.headers.get('x-image-source')).toBe('original');
    expect(await res.text()).toBe('original');
    expect(warnings).toEqual(['edge.image.resize']);
  });
});

describe('canonicalPath', () => {
  it('decodes unreserved escapes and uppercases the others', () => {
    expect(canonicalPath('/%70rivate/x')).toBe('/private/x');
    expect(canonicalPath('/a/%7e%2D%5f')).toBe('/a/~-_');
    expect(canonicalPath('/a/%e2%82%aC')).toBe('/a/%E2%82%AC');
    expect(canonicalPath('/a/%3b')).toBe('/a/%3B');
    expect(canonicalPath('/media/')).toBe('/media/');
    expect(canonicalPath('/')).toBe('/');
  });

  it('refuses encoded separators and dots, dot and empty segments, backslashes, ; and control characters', () => {
    for (const path of [
      '/public/..%2Fprivate/x',
      '/public/..%2fprivate/x',
      '/public%5Cprivate',
      '/a/%2E%2E/private',
      '/a/%2e/private',
      '/a/../private',
      '/a/./private',
      '//private/x',
      '/a//b',
      '/a\\b',
      '/private;x',
      '/a/%00',
      '/a/%1F',
      '/a/%7F',
      '/a/\u0001',
      '/a/%zz',
      '/a/%4',
      'private/x',
    ]) {
      expect([path, canonicalPath(path)]).toEqual([path, undefined]);
    }
  });
});

describe('createEdgeApp signed URLs', () => {
  const KEY = 'edge-test-signing-key-0123456789abcdef';
  const quiet = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } };
  const build = () => {
    const seen: string[] = [];
    const app = createEdgeApp({
      sizing: SIZING,
      origin: 'https://origin.example.test',
      fetch: async (input) => {
        seen.push((input as Request).url);
        return new Response('origin');
      },
      signedUrls: { key: KEY, prefixes: ['/private/'] },
      logger: quiet,
    });
    return { app, seen };
  };

  it('gives 400 for a path without a canonical form and never calls the origin', async () => {
    const { app, seen } = build();
    for (const path of ['/public/..%2Fprivate/x', '/public/..%2fprivate/x', '//private/x', '/private;x/y', '/private;x', '/public%5Cprivate/x', '/private/%00x']) {
      const res = await app.fetch(new Request(`https://example.test${path}`));
      expect([path, res.status]).toEqual([path, 400]);
    }
    expect(seen).toEqual([]);
  });

  it('treats an escaped or dot-segment form of a protected path as the protected path', async () => {
    const { app, seen } = build();
    for (const path of ['/%70rivate/x', '/%70RIVATE/../private/x', '/public/%2e%2E/private/x', '/private/%e2%82%ac']) {
      const res = await app.fetch(new Request(`https://example.test${path}`));
      expect([path, res.status]).toEqual([path, 403]);
    }
    expect(seen).toEqual([]);
  });

  it('checks the signature over the canonical path and sends the canonical path to the origin', async () => {
    const { app, seen } = build();
    const exp = Math.floor(Date.now() / 1000) + 600;
    const signed = await signUrl('https://example.test/%70rivate/%e2%82%ac', KEY, exp);
    expect(new URL(signed).pathname).toBe('/private/%E2%82%AC');
    const raw = signed.replace('/private/%E2%82%AC', '/%70rivate/%e2%82%ac');
    for (const url of [signed, raw]) {
      const res = await app.fetch(new Request(url));
      expect([url, res.status]).toEqual([url, 200]);
    }
    expect(seen.map((u) => new URL(u).pathname)).toEqual(['/private/%E2%82%AC', '/private/%E2%82%AC']);
    const other = await app.fetch(new Request(signed.replace('/private/%E2%82%AC', '/%70rivate/y')));
    expect(other.status).toBe(403);
  });

  it('sends an open path to the origin in canonical form', async () => {
    const { app, seen } = build();
    const res = await app.fetch(new Request('https://example.test/%70ublic/a'));
    expect(res.status).toBe(200);
    expect(seen).toEqual(['https://origin.example.test/public/a']);
  });
});

it('the fixture folder holds the app entry', () => {
  expect(readFileSync(join(APP_DIR, 'edge-app.mts'), 'utf8')).toContain('createEdgeApp');
});

describe('createEdgeApp with ssr', () => {
  const SERVER_PAGE = '<!doctype html><html><head><title>Server</title></head><body>page</body></html>';
  const quiet = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } };

  function ssrApp() {
    const origin: string[] = [];
    const assets: string[] = [];
    const app = createEdgeApp({
      sizing: SIZING,
      ssr: true,
      shell: {},
      segments,
      head: { origin: 'https://example.test', pages: { '/pricing': { 'en-US': { title: 'Pricing' } } } },
      origin: async (req) => {
        origin.push(`${req.method} ${new URL(req.url).pathname}`);
        return new Response(SERVER_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'x-lw-ssr': '1' } });
      },
      logger: quiet,
    });
    const binding = {
      fetch: async (req: Request) => {
        assets.push(new URL(req.url).pathname);
        return new Response('export {}', { headers: { 'content-type': 'text/javascript' } });
      },
    };
    const fetchPath = (path: string, method = 'GET') => app.fetch(new Request(new URL(path, 'https://example.test'), { method }), { ASSETS: binding });
    return { fetchPath, origin, assets };
  }

  it('sends a document request to the origin', async () => {
    const { fetchPath, origin, assets } = ssrApp();
    await fetchPath('/en/reader/42');
    await fetchPath('/en/reader/42', 'HEAD');
    expect(origin).toEqual(['GET /en/reader/42', 'HEAD /en/reader/42']);
    expect(assets).toEqual([]);
  });

  it('serves an asset from the assets binding', async () => {
    const { fetchPath, origin, assets } = ssrApp();
    const res = await fetchPath('/assets/app-abc.js');
    expect([res.status, await res.text()]).toEqual([200, 'export {}']);
    expect([assets, origin]).toEqual([['/assets/app-abc.js'], []]);
  });

  it('writes no second head into a server-rendered document', async () => {
    const { fetchPath } = ssrApp();
    expect(await (await fetchPath('/en/pricing')).text()).toBe(SERVER_PAGE);
  });
});
