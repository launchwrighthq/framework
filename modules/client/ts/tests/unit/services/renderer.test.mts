import { HTTP_MIDDLEWARE, PAGE_HEAD, routes } from '@launchwrighthq/http';
import type { ResolvedSsr } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import {
  inProcessApi,
  notFound,
  type PageMap,
  type RawApi,
  redirect,
  type RootModule,
  TELEGRAM_SDK_URL,
  TELEGRAM_THEME_SCRIPT_ID,
  telegramThemeScript,
} from '../../../src/index.mts';
import { createPageRenderer, type PageRendererOptions, type ViteManifestChunk } from '../../../src/services/server.mts';
import { type FakeComponent, fakeAdapter, payloadOf, serveRenderer } from '../../support/fake-adapter.mts';

const TEMPLATE =
  '<!doctype html><html lang="xx"><head><meta charset="utf-8"><meta name="test-marker" content="kept"><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>';

const MANIFEST: Record<string, ViteManifestChunk> = {
  'virtual:lw-client-entry': { file: 'assets/entry-a1.js', isEntry: true, css: ['assets/entry-b2.css'], imports: ['_shared.js'] },
  '_shared.js': { file: 'assets/shared-c3.js', css: ['assets/shared-d4.css'] },
  'src/pages/home.page.tsx': { file: 'assets/home-e5.js', isDynamicEntry: true, css: ['assets/home-f6.css'], imports: ['_shared.js', '_card.js'] },
  '_card.js': { file: 'assets/card-g7.js', css: ['assets/card-h8.css'], imports: ['_icons.js'] },
  '_icons.js': { file: 'assets/icons-i9.js' },
};

const ROOT: RootModule<FakeComponent> = { default: '<main>{children}</main>', notFound: '<p>404 page</p>', error: '<p>error page</p>' };

const loads: string[] = [];

const PAGES: PageMap<FakeComponent> = {
  home: { default: '<p>home</p>', load: () => ({ items: ['a'] }), head: () => ({ title: 'Home', description: 'Page desc' }) },
  offPage: {
    default: '<p>off</p>',
    fallback: '<p>loading</p>',
    load: () => {
      loads.push('offPage');
      return {};
    },
  },
  offOverride: { default: '<p>on again</p>', ssr: true },
  moved: { default: '', load: () => redirect('/next') },
  missing: { default: '', load: () => notFound() },
  broken: {
    default: '',
    load: () => {
      throw new Error('db down');
    },
  },
  crash: {
    default: () => {
      throw new Error('render exploded');
    },
  },
  echo: { default: '<p>echo</p>', load: ({ query }) => ({ text: query.text }) },
  where: { default: '<p>where</p>', load: ({ mini }) => ({ mini }) },
  session: { default: '<p>session</p>', load: async ({ api }) => (await (api as RawApi).fetch('/me')).json() },
};

const TABLE = routes((r) => {
  r.group({ name: 'site', locales: 'none' }, (g) => {
    for (const page of ['home', 'moved', 'missing', 'broken', 'crash', 'echo', 'session', 'where']) g.page(page === 'home' ? '/' : `/${page}`, page);
  });
  r.group({ name: 'off', locales: 'none', prefix: '/off', ssr: false }, (g) => {
    g.page('/a', 'offPage');
    g.page('/b', 'offOverride');
  });
});

type Options = Partial<PageRendererOptions<FakeComponent>>;

async function serve(opts: Options = {}, before: Parameters<typeof serveRenderer>[2] = () => undefined) {
  const adapter = fakeAdapter({ headHtml: ({ nonce }) => `<script${nonce === undefined ? '' : ` nonce="${nonce}"`}>hydration()</script>` });
  const served = await serveRenderer(
    () => createPageRenderer(adapter, { pages: PAGES, root: ROOT, template: TEMPLATE, manifest: MANIFEST, pageFiles: { home: 'src/pages/home.page.tsx' }, api: () => ({}), ...opts }),
    TABLE,
    before,
  );
  return { ...served, adapter };
}

function logged(lines: ReadonlyArray<Record<string, unknown>>, msg: string): Record<string, unknown> | undefined {
  return lines.find((line) => line.msg === msg);
}

describe('createPageRenderer', () => {
  it('renders a page on the server when only the app switch is on', async () => {
    const { hono } = await serve();
    const res = await hono.request('/');
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('<div id="app"><main><p>home</p></main></div>');
    expect(payloadOf(html)).toMatchObject({ page: 'home', ssr: true, content: 'page', data: { items: ['a'] }, base: '/' });
  });

  it('lets the page switch win over the group switch and the group over the app', async () => {
    loads.length = 0;
    const { hono } = await serve({ ssr: { enabled: true, stream: true } });
    const off = await (await hono.request('/off/a')).text();
    expect(off).toContain('<div id="app"><main><p>loading</p></main></div>');
    expect(payloadOf(off)).toMatchObject({ page: 'offPage', ssr: false, content: 'fallback' });
    expect(loads).toEqual([]);
    const on = await (await hono.request('/off/b')).text();
    expect(on).toContain('<main><p>on again</p></main>');
    expect(payloadOf(on)).toMatchObject({ ssr: true, content: 'page' });
  });

  it('sends the fallback of each page when the app switch is off', async () => {
    const { hono } = await serve({ ssr: { enabled: false, stream: true } });
    const html = await (await hono.request('/')).text();
    expect(payloadOf(html)).toMatchObject({ page: 'home', ssr: false, content: 'fallback' });
    expect(html).toContain('<div id="app"><main></main></div>');
  });

  it('keeps the template head and sets the locale attributes and document headers', async () => {
    const { hono } = await serve();
    const res = await hono.request('/', { headers: { cookie: 'lw_theme=dark' } });
    const html = await res.text();
    expect(html.startsWith('<!doctype html><html lang="en" dir="ltr" data-theme="dark"><head><meta charset="utf-8"><meta name="test-marker" content="kept">')).toBe(true);
    expect(html.indexOf('</div><script type="application/json" id="__lw_page">')).toBeGreaterThan(html.indexOf('<div id="app">'));
    expect(Object.fromEntries(['content-type', 'cache-control', 'vary', 'x-lw-ssr', 'accept-ch', 'content-language'].map((h) => [h, res.headers.get(h)]))).toEqual({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
      vary: 'cookie, accept-language',
      'x-lw-ssr': '1',
      'accept-ch': 'Sec-CH-UA-Mobile',
      'content-language': 'en',
    });
  });

  it('links every stylesheet of the page graph before the app markup', async () => {
    const { hono } = await serve({ maxPreloads: 2 });
    const html = await (await hono.request('/')).text();
    const app = html.indexOf('<div id="app">');
    for (const css of ['entry-b2', 'shared-d4', 'home-f6', 'card-h8']) {
      const at = html.indexOf(`<link rel="stylesheet" href="/assets/${css}.css">`);
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeLessThan(app);
    }
    expect(html.match(/rel="modulepreload"/g)).toHaveLength(2);
    expect(html).toContain('<link rel="modulepreload" href="/assets/home-e5.js">');
    expect(html).toContain('<script type="module" src="/assets/entry-a1.js"></script></body></html>');
  });

  it('answers a redirect of load with its location and no body', async () => {
    const { hono } = await serve();
    const res = await hono.request('/moved');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/next');
    expect(await res.text()).toBe('');
  });

  it('renders the root not-found page with 404 for notFound in load', async () => {
    const { hono } = await serve();
    const res = await hono.request('/missing');
    const html = await res.text();
    expect(res.status).toBe(404);
    expect(html).toContain('<main><p>404 page</p></main>');
    expect(payloadOf(html)).toMatchObject({ content: 'not-found', status: 404 });
  });

  it('renders the root error page with 500 and logs a failed load', async () => {
    const { hono, lines } = await serve();
    const res = await hono.request('/broken');
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('<main><p>error page</p></main>');
    expect(logged(lines, 'client.ssr.load_failed')).toMatchObject({ level: 'error', page: 'broken', path: '/broken', error: 'db down' });
  });

  it('sends the client-rendered document with 500 when the render throws in production', async () => {
    const { hono, lines } = await serve();
    const res = await hono.request('/crash');
    const html = await res.text();
    expect(res.status).toBe(500);
    expect(html).toContain('<div id="app"></div>');
    expect(payloadOf(html)).toMatchObject({ page: 'crash', ssr: false, content: 'page', status: 500 });
    expect(html).not.toContain('hydration()');
    expect(logged(lines, 'client.ssr.failed')).toMatchObject({ page: 'crash', path: '/crash', error: 'render exploded' });
  });

  it('sends the stack page when the render throws in dev', async () => {
    const { hono, lines } = await serve({ dev: true });
    const res = await hono.request('/crash');
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('render exploded');
    expect(logged(lines, 'client.ssr.failed')).toMatchObject({ page: 'crash' });
  });

  it('asks for a complete stream for a crawler and with streaming off', async () => {
    const reader = await serve();
    await reader.hono.request('/', { headers: { 'user-agent': 'Mozilla/5.0' } });
    await reader.hono.request('/', { headers: { 'user-agent': 'Googlebot/2.1' } });
    expect(reader.adapter.calls.map((c) => c.opts.complete)).toEqual([false, true]);
    const whole = await serve({ ssr: { enabled: true, stream: false } satisfies ResolvedSsr });
    await whole.hono.request('/');
    expect(whole.adapter.calls[0]?.opts.complete).toBe(true);
  });

  it('merges the PAGE_HEAD tags under the head of the page', async () => {
    const { hono } = await serve({}, (app) =>
      app.instance(PAGE_HEAD, async () => ({
        title: 'Seo title',
        description: 'Seo desc',
        canonical: 'https://x.test/',
        meta: [{ property: 'og:type', content: 'website' }],
        links: [{ rel: 'alternate', hreflang: 'de', href: 'https://x.test/de/' }],
        jsonLd: [{ '@type': 'WebSite' }],
      })),
    );
    const html = await (await hono.request('/')).text();
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html).toContain('<title>Home</title>');
    expect(html).toContain('<meta property="og:title" content="Home">');
    expect(html.match(/name="description"/g)).toHaveLength(1);
    expect(html).toContain('<meta name="description" content="Page desc">');
    expect(html).toContain('<meta property="og:type" content="website">');
    expect(html).toContain('<link rel="canonical" href="https://x.test/">');
    expect(html).toContain('<link rel="alternate" hreflang="de" href="https://x.test/de/">');
    expect(html).toContain('<script type="application/ld+json">{"@type":"WebSite"}</script>');
  });

  it('puts the Telegram scripts first in the head of a Mini App document', async () => {
    const { hono } = await serve({ mini: true, base: '/tg/' });
    const html = await (await hono.request('/', { headers: { cookie: 'lw_theme=dark' } })).text();
    const head = html.slice(html.indexOf('<head>') + '<head>'.length);
    expect(head.startsWith(`<script src="${TELEGRAM_SDK_URL}"></script><script id="${TELEGRAM_THEME_SCRIPT_ID}">${telegramThemeScript()}</script><meta charset="utf-8">`)).toBe(true);
    expect(html.startsWith('<!doctype html><html lang="en" dir="ltr"><head>')).toBe(true);
    expect(payloadOf(html)).toMatchObject({ mini: true, base: '/tg/' });
    const noSdk = await serve({ mini: true, miniSdk: false });
    expect(await (await noSdk.hono.request('/')).text()).not.toContain(TELEGRAM_SDK_URL);
  });

  it('keeps the one theme script of a built template whose copy the build minified', async () => {
    // The squeeze of the build rewrites the script body and keeps its attributes as written.
    const sdk = `<script src="${TELEGRAM_SDK_URL}"></script>`;
    const minified = `<script id="${TELEGRAM_THEME_SCRIPT_ID}">(function(){try{var e=document.documentElement;e.setAttribute(\`data-theme\`,\`dark\`)}catch(t){console.error(t)}})();</script>`;
    const built = TEMPLATE.replace('<head>', `<head>${sdk}${minified}`);
    const { hono } = await serve({ mini: true, base: '/tg/', template: built });
    const html = await (await hono.request('/')).text();
    const head = html.slice(html.indexOf('<head>') + '<head>'.length);
    expect(head.startsWith(`${sdk}${minified}<meta charset="utf-8">`)).toBe(true);
    expect(html.split(`id="${TELEGRAM_THEME_SCRIPT_ID}"`)).toHaveLength(2);
    expect(html.split(TELEGRAM_SDK_URL)).toHaveLength(2);
  });

  it('tells load whether the document is a Mini App document', async () => {
    const web = await serve();
    const mini = await serve({ mini: true, base: '/tg/' });
    expect(payloadOf(await (await web.hono.request('/where')).text()).data).toEqual({ mini: false });
    expect(payloadOf(await (await mini.hono.request('/where')).text()).data).toEqual({ mini: true });
  });

  it('keeps a loader value that closes the script tag as data', async () => {
    const { hono } = await serve();
    const text = '</script><script>alert(1)</script>';
    const html = await (await hono.request(`/echo?text=${encodeURIComponent(text)}`)).text();
    const payload = html.slice(html.indexOf('id="__lw_page"'), html.lastIndexOf('<script type="module"'));
    expect(payload).not.toContain('</script><script>alert(1)');
    expect(payload).toContain('\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e');
    expect(payloadOf(html).data).toEqual({ text });
  });

  it('puts the request nonce on every script of the document', async () => {
    const { hono } = await serve({ mini: true }, (app) =>
      app.instance(HTTP_MIDDLEWARE, [
        async (ctx, next) => {
          ctx.vars.set('cspNonce', 'n0nce');
          return next();
        },
      ]),
    );
    const html = await (await hono.request('/')).text();
    const scripts = html.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBe(5);
    for (const tag of scripts) expect(tag).toContain('nonce="n0nce"');
  });

  it('logs a payload above the configured size', async () => {
    const { hono, lines } = await serve({ payloadKb: 0.01 });
    await (await hono.request('/')).text();
    expect(logged(lines, 'client.ssr.payload_large')).toMatchObject({ level: 'warn', page: 'home', limitBytes: 10.24 });
  });

  it('copies a cookie that an inner API call sets to the document', async () => {
    const call = async (req: Request): Promise<Response> =>
      new Response(JSON.stringify({ cookie: req.headers.get('cookie') }), { headers: { 'set-cookie': 'sid=new; Path=/; HttpOnly' } });
    const { hono } = await serve({ api: (ctx) => inProcessApi(ctx, call) });
    const res = await hono.request('/session', { headers: { cookie: 'sid=old' } });
    expect(payloadOf(await res.text()).data).toEqual({ cookie: 'sid=old' });
    // The CSRF middleware of http adds its own cookie to the document too.
    expect(res.headers.getSetCookie()).toContain('sid=new; Path=/; HttpOnly');
  });
});
