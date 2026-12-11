import { createHash } from 'node:crypto';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildHonoApp, documentCsp, httpProvider, NODE_MIDDLEWARE, NODE_SERVER_HOOKS, PAGE_RENDERER, routes, WEB_DOCUMENT_HEADERS } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, resolveApps } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { TELEGRAM_SDK_URL, TELEGRAM_THEME_SCRIPT_ID, telegramThemeScript } from '../../../src/index.mts';
import { bindPageRenderers, type BindPageRenderersOptions, type DevServers, type DevSsrHandle } from '../../../src/services/server.mts';
import { payloadOf } from '../../support/fake-adapter.mts';

const BUNDLE = join(dirname(fileURLToPath(import.meta.url)), '../../support/ssr-bundle');
const SERVER_ENTRY = join(BUNDLE, 'server/entry-server.mjs');

const opened: DevServers[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((d) => d.close()));
});

const TABLE = routes((r) =>
  r.group({ name: 'site', locales: 'none' }, (g) => {
    g.page('/', 'home');
    g.page('/items/:id', 'item');
  }),
);

/** `TABLE` and a group with `ssr: true`, which renders on the server in an app with SSR off. */
const LIVE_TABLE = routes((r) => {
  r.group({ name: 'site', locales: 'none' }, (g) => g.page('/', 'home'));
  r.group({ name: 'live', locales: 'none', prefix: '/live', ssr: true }, (g) => g.page('/items/:id', 'item'));
});

/** A `createDevSsr` whose server entry is the fixture bundle. `started` gets the options of each start. */
function fakeDevSsr(started: Array<{ root: string }>): NonNullable<BindPageRenderersOptions['createDevSsr']> {
  return async (o) => {
    started.push(o);
    return {
      middleware: (_req, _res, next) => next(),
      loadServerEntry: async () => import(pathToFileURL(SERVER_ENTRY).href),
      template: async () => '<!doctype html><html><head><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>',
      close: async () => undefined,
    };
  };
}

/** A project root with the built bundles of web app `client`. The server entry re-exports the fixture, whose imports are relative. */
async function builtProject(opts: { mini?: boolean } = {}): Promise<string> {
  const root = await tmpDir();
  const parts: Array<[string, string]> = [['client', 'dist/client']];
  if (opts.mini === true) parts.push(['mini/client', 'dist/client/mini']);
  for (const [from, to] of parts) {
    await cp(join(BUNDLE, from), join(root, to, 'client'), { recursive: true });
    await mkdir(join(root, to, 'server'), { recursive: true });
    await writeFile(join(root, to, 'server', 'entry-server.mjs'), `export * from '${pathToFileURL(SERVER_ENTRY).href}';\n`);
  }
  return root;
}

async function boot(root: string, opts: { miniApp?: boolean; ssr?: boolean; missingBundle?: 'fail' | 'skip'; dev?: boolean; bind?: Omit<BindPageRenderersOptions, 'root'>; table?: typeof TABLE } = {}) {
  const lines: Array<Record<string, unknown>> = [];
  const app: App = createApp({
    providers: [httpProvider, fixedSizingProvider],
    config: {
      apps: resolveApps({ apps: { api: { runtime: 'node' }, client: { runtime: 'web', servedBy: 'api', ...(opts.ssr === undefined ? {} : { ssr: opts.ssr }), ...(opts.miniApp === true ? { miniApp: true } : {}) } } }),
      client: { ssr: { missingBundle: opts.missingBundle ?? 'fail', miniSdk: true } },
      ...(opts.dev === true ? { kernel: { dev: true } } : {}),
    },
    logger: jsonLogger({ write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) }),
  });
  await app.boot();
  const devServers = await bindPageRenderers(app, { root, ...opts.bind });
  return { app, lines, devServers, hono: buildHonoApp(app, [opts.table ?? TABLE]) };
}

describe('bindPageRenderers', () => {
  it('renders a page route from the built server bundle with the template head', async () => {
    const { hono } = await boot(await builtProject());
    const res = await hono.request('/');
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('<meta name="fixture" content="bundle-head">');
    expect(html).toContain('<div id="app"><p>home at /</p></div>');
    expect(html.indexOf('<link rel="stylesheet" href="/assets/home-d4.css">')).toBeLessThan(html.indexOf('<div id="app">'));
    expect(html.indexOf('<link rel="stylesheet" href="/assets/entry-b2.css">')).toBeLessThan(html.indexOf('<div id="app">'));
    expect(html.match(/src="\/assets\/entry-a1\.js"/g)).toHaveLength(1);
    expect(payloadOf(html).routes).toEqual([
      { path: '/', page: 'home', locales: 'none' },
      { path: '/items/:id', page: 'item', locales: 'none' },
    ]);
  });

  it('serves hashed assets for a year and documents with no store', async () => {
    const { hono } = await boot(await builtProject());
    expect((await hono.request('/assets/entry-a1.js')).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await hono.request('/robots.txt')).headers.get('cache-control')).toBe('public, max-age=300');
    const doc = await hono.request('/');
    expect(doc.headers.get('cache-control')).toBe('private, no-store');
    expect(doc.headers.get('x-lw-ssr')).toBe('1');
    expect((await hono.request('/.vite/manifest.json')).status).toBe(404);
  });

  it('stops the boot when the server bundle is missing and names the path', async () => {
    const root = await tmpDir();
    await expect(boot(root)).rejects.toMatchObject({ code: 'client.ssr.bundle_missing', message: expect.stringContaining(join(root, 'dist/client/server/entry-server.mjs')) });
  });

  it('stops the boot of an SSR-off app on generated entries whose server bundle is missing', async () => {
    const root = await tmpDir();
    // An app folder with no index.html uses the generated entries, so its documents come from the bundle.
    await mkdir(join(root, 'apps/client'), { recursive: true });
    await expect(boot(root, { ssr: false })).rejects.toMatchObject({ code: 'client.ssr.bundle_missing', message: expect.stringContaining('also with ssr: false') });
  });

  it('logs a missing bundle at warn and binds no renderer with missingBundle skip', async () => {
    const { app, lines } = await boot(await tmpDir(), { missingBundle: 'skip' });
    expect(app.has(PAGE_RENDERER)).toBe(false);
    expect(lines.find((l) => l.msg === 'client.ssr.bundle_missing')).toMatchObject({ level: 'warn', app: 'client', mini: false });
  });

  it('renders Mini App documents under the mount from the Mini App bundle', async () => {
    const { hono } = await boot(await builtProject({ mini: true }), { miniApp: true });
    const home = await (await hono.request('/tg/')).text();
    expect(home).toContain('<div id="app"><p>home at /tg/</p></div>');
    expect(home.slice(home.indexOf('<head>') + '<head>'.length).trimStart().startsWith(`<script src="${TELEGRAM_SDK_URL}"></script><script id="${TELEGRAM_THEME_SCRIPT_ID}">${telegramThemeScript()}</script>`)).toBe(true);
    const item = await (await hono.request('/tg/items/7')).text();
    expect(item).toContain('<p>item at /tg/</p>');
    expect(payloadOf(item)).toMatchObject({ page: 'item', params: { id: '7' }, mini: true, base: '/tg/' });
    expect((await hono.request('/tg/assets/mini-e5.js')).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    // Telegram Web frames the Mini App; browsers ignore X-Frame-Options when the policy names frame-ancestors.
    expect((await hono.request('/tg/items/7')).headers.get('content-security-policy')).toBe("frame-ancestors 'self' https://web.telegram.org; object-src 'none'; base-uri 'self'");
    expect((await hono.request('/')).headers.get('content-security-policy')).toBe("frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
    expect(await (await hono.request('/')).text()).toContain('<p>home at /</p>');
  });

  it('starts the dev server of Vite with the HTTP server of serveNode and renders through it', async () => {
    const root = await tmpDir();
    const started: Array<{ root: string; httpServer?: Server; importExternal?: unknown }> = [];
    let loads = 0;
    let closed = 0;
    const middleware: DevSsrHandle['middleware'] = (_req, _res, next) => next();
    const createDevSsr = async (o: { root: string; httpServer?: Server; importExternal?: unknown }): Promise<DevSsrHandle> => {
      started.push(o);
      return {
        middleware,
        loadServerEntry: async () => {
          loads += 1;
          return import(pathToFileURL(SERVER_ENTRY).href);
        },
        template: async (url) => `<!doctype html><html><head><meta name="dev" content="${url}"><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>`,
        close: async () => void (closed += 1),
      };
    };
    const { app, hono, devServers } = await boot(root, { dev: true, bind: { createDevSsr } });
    expect(started).toEqual([]);
    const httpServer = createServer();
    for (const hook of app.get(NODE_SERVER_HOOKS)) hook(httpServer);
    expect(started).toEqual([{ root: join(root, 'apps/client'), httpServer, importExternal: expect.any(Function) }]);
    expect(app.get(NODE_MIDDLEWARE)).toHaveLength(1);
    const html = await (await hono.request('/?a=1')).text();
    await hono.request('/');
    expect(html).toContain('<meta name="dev" content="/?a=1">');
    expect(html).toContain('<p>home at /</p>');
    expect(loads).toBe(2);
    expect(started).toHaveLength(1);
    await devServers.close();
    expect(closed).toBe(1);
  });

  it('starts the dev server with hot updates off for a request that comes before serveNode', async () => {
    const started: Array<{ httpServer?: Server }> = [];
    const createDevSsr = async (o: { httpServer?: Server }): Promise<DevSsrHandle> => {
      started.push(o);
      return {
        middleware: (_req, _res, next) => next(),
        loadServerEntry: async () => import(pathToFileURL(SERVER_ENTRY).href),
        template: async () => '<!doctype html><html><head><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>',
        close: async () => undefined,
      };
    };
    const { hono, devServers } = await boot(await tmpDir(), { dev: true, bind: { createDevSsr } });
    opened.push(devServers);
    expect(await (await hono.request('/')).text()).toContain('<p>home at /</p>');
    expect(started.map((o) => o.httpServer)).toEqual([undefined]);
  });

  it('renders a web app with SSR off on the generated entries through the dev server', async () => {
    // No index.html in the app folder: the generated entries. The fake adapter streams every page, so the payload shows the choice.
    const root = await tmpDir();
    await mkdir(join(root, 'apps/client'), { recursive: true });
    const started: Array<{ root: string }> = [];
    const { hono, devServers } = await boot(root, { dev: true, ssr: false, table: LIVE_TABLE, bind: { createDevSsr: fakeDevSsr(started) } });
    opened.push(devServers);
    const home = await (await hono.request('/')).text();
    expect(payloadOf(home)).toMatchObject({ page: 'home', ssr: false, content: 'fallback' });
    const live = await (await hono.request('/live/items/7')).text();
    expect(payloadOf(live)).toMatchObject({ page: 'item', ssr: true, content: 'page' });
    expect(started.map((o) => o.root)).toEqual([join(root, 'apps/client')]);
  });

  it('leaves a web app with SSR off and its own module script to its own dev process', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'apps/client'), { recursive: true });
    await writeFile(join(root, 'apps/client/index.html'), '<body><div id="app"></div><script type="module" src="/src/main.tsx"></script></body>');
    const started: Array<{ root: string }> = [];
    const { app, devServers } = await boot(root, { dev: true, ssr: false, bind: { createDevSsr: fakeDevSsr(started) } });
    opened.push(devServers);
    expect(app.has(PAGE_RENDERER)).toBe(false);
    expect(started).toEqual([]);
  });
});

describe('bindPageRenderers with a client-rendered web app', () => {
  const HTML = { accept: 'text/html' };
  const API = routes((r) => r.get('/api/ping', () => 'pong'));

  /** A project root with a build of web app `console` in `dir`, relative to the root. */
  async function consoleProject(dir: string): Promise<string> {
    const root = await tmpDir();
    await mkdir(join(root, dir, 'assets'), { recursive: true });
    await writeFile(join(root, dir, 'index.html'), '<!doctype html><div id="console"></div>');
    await writeFile(join(root, dir, 'assets', 'console-c3.js'), 'console.log(3)');
    return root;
  }

  async function bootConsole(root: string, opts: { withClient?: boolean; dev?: boolean } = {}) {
    const lines: Array<Record<string, unknown>> = [];
    const app: App = createApp({
      providers: [httpProvider, fixedSizingProvider],
      config: {
        apps: resolveApps({
          apps: { api: { runtime: 'node' }, console: { runtime: 'web', path: 'apps/admin', servedBy: 'api', ssr: false }, ...(opts.withClient === true ? { client: { runtime: 'web', servedBy: 'api' } } : {}) },
        }),
        client: { ssr: { missingBundle: 'skip', miniSdk: true } },
        ...(opts.dev === true ? { kernel: { dev: true } } : {}),
      },
      logger: jsonLogger({ write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) }),
    });
    await app.boot();
    opened.push(await bindPageRenderers(app, { root }));
    return { app, lines, hono: buildHonoApp(app, [API]) };
  }

  it('serves the build of lw build with the document for a deep link and no renderer', async () => {
    const { app, hono } = await bootConsole(await consoleProject('dist/console/client'));
    const [asset, deep, miss, ping] = [await hono.request('/assets/console-c3.js'), await hono.request('/accounts/7', { headers: HTML }), await hono.request('/api/nope', { headers: HTML }), await hono.request('/api/ping', { headers: HTML })];
    expect(app.has(PAGE_RENDERER)).toBe(false);
    expect([asset.headers.get('cache-control'), deep.status, deep.headers.get('cache-control'), await deep.text(), miss.status, await ping.text()]).toEqual([
      'public, max-age=31536000, immutable',
      200,
      'no-store',
      '<!doctype html><div id="console"></div>',
      404,
      'pong',
    ]);
  });

  it('sends the headers of a bound WEB_DOCUMENT_HEADERS with the document, and with no file', async () => {
    const root = await consoleProject('dist/console/client');
    const inline = "document.documentElement.dataset.theme = 'dark';";
    await writeFile(join(root, 'dist/console/client/index.html'), `<!doctype html><script>${inline}</script><div id="console"></div>`);
    const plain = await (await bootConsole(root)).hono.request('/accounts/7', { headers: HTML });
    // A second boot: the file server keeps the document headers until the document changes.
    const { app, hono } = await bootConsole(root);
    // Bound after the boot binding ran, as a project provider that boots later does.
    app.instance(WEB_DOCUMENT_HEADERS, (html) => ({ 'content-security-policy': documentCsp(html, { media: ['https://media.example.com'] }) }));
    const [deep, asset, miss] = [await hono.request('/accounts/7', { headers: HTML }), await hono.request('/assets/console-c3.js'), await hono.request('/api/nope', { headers: HTML })];
    const hash = `'sha256-${createHash('sha256').update(inline, 'utf8').digest('base64')}'`;
    // Without the binding, and for a file, the policy is the one of config `http.securityHeaders`.
    const config = "frame-ancestors 'self'; object-src 'none'; base-uri 'self'";
    expect([plain.headers.get('cache-control'), plain.headers.get('content-security-policy')]).toEqual(['no-store', config]);
    expect([deep.status, deep.headers.get('cache-control'), deep.headers.get('content-security-policy')]).toEqual([
      200,
      'no-store',
      `default-src 'self'; script-src 'self' ${hash}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: https://media.example.com; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`,
    ]);
    expect([asset.status, asset.headers.get('content-security-policy'), miss.status, miss.headers.get('content-security-policy')]).toEqual([200, config, 404, config]);
  });

  it('serves the dist folder of a web app with its own module script when lw build wrote no bundle', async () => {
    const root = await consoleProject('apps/admin/dist');
    await writeFile(join(root, 'apps/admin/index.html'), '<div id="console"></div><script type="module" src="/src/main.tsx"></script>');
    const { hono } = await bootConsole(root);
    const deep = await hono.request('/', { headers: HTML });
    expect([deep.status, deep.headers.get('cache-control')]).toEqual([200, 'no-store']);
  });

  it('mounts no build beside a web app that renders on the server', async () => {
    const { hono } = await bootConsole(await consoleProject('dist/console/client'), { withClient: true });
    expect([(await hono.request('/accounts/7', { headers: HTML })).status, (await hono.request('/assets/console-c3.js')).status]).toEqual([404, 404]);
  });

  it('mounts no build of a web app on the generated entries, whose documents the server renders', async () => {
    // The app folder holds no index.html, so the app uses the generated entries also with ssr: false.
    const { hono } = await bootConsole(await consoleProject('apps/admin/dist'));
    expect((await hono.request('/', { headers: HTML })).status).toBe(404);
  });

  it('mounts no build in a dev process', async () => {
    const { hono } = await bootConsole(await consoleProject('dist/console/client'), { dev: true });
    expect((await hono.request('/accounts/7', { headers: HTML })).status).toBe(404);
  });

  it('logs a missing build and mounts nothing', async () => {
    const root = await tmpDir();
    const { hono, lines } = await bootConsole(root);
    expect((await hono.request('/accounts/7', { headers: HTML })).status).toBe(404);
    expect(lines.find((l) => l.msg === 'client.web_build.missing')).toMatchObject({ app: 'console', dirs: [join(root, 'dist/console/client'), join(root, 'apps/admin/dist')] });
  });
});
