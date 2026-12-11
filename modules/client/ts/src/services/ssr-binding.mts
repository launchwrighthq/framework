// The boot binding of server rendering: the serving node app gets one `PAGE_RENDERER` for the web
// apps that it serves, from their built server bundles, or from Vite in a dev process. It also
// serves the client bundles, the Mini App documents under the mount, and the build of a
// client-rendered web app when the node app renders no web app on the server.
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { csrf, HTTP_MIDDLEWARE, type HttpConfig, type Middleware, NODE_MIDDLEWARE, NODE_SERVER_HOOKS, type NodeMiddleware, PAGE_RENDERER, type PageRenderer, type PageRouteInfo, pageRoutesOf, type RequestContext, type RouteEntry, securityHeadersConfig, staticFiles, WEB_DOCUMENT_HEADERS, withFrameAncestors } from '@launchwrighthq/http';
import { type I18nConfig } from '@launchwrighthq/i18n';
import { fileLoader } from '@launchwrighthq/i18n/server';
import { type App, APP, CONFIG, LaunchwrightError, LOGGER, messageOf, optionalPeer, projectRoot, rendersDocuments, type ResolvedApp, RUNNING_APP, type ResolvedSsr, SERVER_ENTRY_FILE, servedWebApps, ssrOutDirs, storeApps } from '@launchwrighthq/kernel';
import type { ClientConfig } from '../config.mts';
import type { ClientRoute } from './document.mts';
import type { PageI18nOptions } from './i18n.mts';
import { matchRoute, pathBelow, type RouteMatch } from './router.mts';
import type { ServerEntryModule, ServerEntryOptions } from './server-entry.mts';
import { FRAMEWORK_TEMPLATE } from './template.mts';
import type { ViteManifestChunk } from './renderer.mts';

/** The part of `DevSsr` of `@launchwrighthq/build` that the binding uses. */
export interface DevSsrHandle {
  middleware: NodeMiddleware;
  loadServerEntry(): Promise<unknown>;
  template(url: string): Promise<string>;
  close(): Promise<void>;
}

export interface CreateDevSsrOptions {
  root: string;
  mini?: { mount: string };
  /** The HTTP server of the node app: Vite puts its hot update socket on it. */
  httpServer?: Server;
  /** Imports a module that the dev server keeps outside, here, so it shares the framework packages of the app. */
  importExternal?: (url: string) => Promise<unknown>;
}

export type CreateDevSsr = (opts: CreateDevSsrOptions) => Promise<DevSsrHandle>;

export interface BindPageRenderersOptions {
  /** The project root. Default: the folder of `launchwright.config.ts` above the working folder. */
  root?: string;
  /** Imports a built server entry. Default: a dynamic `import()` of the file URL. */
  loadModule?: (file: string) => Promise<ServerEntryModule>;
  /** Starts Vite for a web app in a dev process. Default: `createDevSsr` of `@launchwrighthq/build`. */
  createDevSsr?: CreateDevSsr;
}

/** The Vite servers of a dev process. The client provider closes them at shutdown. */
export interface DevServers {
  close(): Promise<void>;
}

/** One web app or Mini App with its renderer. */
interface Target {
  name: string;
  base: string;
  renderer: PageRenderer;
}

/** The facts that every target of one boot shares. */
interface BindContext {
  app: App;
  root: string;
  settings: ClientConfig['ssr'];
  payloadKb: number;
  opts: BindPageRenderersOptions;
  devServers: DevServers[];
  nodeMiddleware: NodeMiddleware[];
  httpMiddleware: Middleware[];
  serverHooks: Array<(server: Server) => void>;
}

const BUNDLE_EXCLUDE = ['index.html', '.vite/manifest.json', '.vite/ssr-manifest.json'];
const DEFAULT_PAYLOAD_KB = 64;
/** Telegram Web (`/k/` and `/a/`) runs a Mini App in an iframe of this origin. */
const TELEGRAM_FRAME_ANCESTORS = ['https://web.telegram.org'];

/** Config `build.budget.payloadKb`, or 64 when the app has no `build` section. */
function payloadKbOf(app: App): number {
  try {
    return app.get(CONFIG).section<{ budget?: { payloadKb?: number } }>('build').budget?.payloadKb ?? DEFAULT_PAYLOAD_KB;
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return DEFAULT_PAYLOAD_KB;
    throw err;
  }
}

/** The catalogs of config section `i18n` under the project root, or none when the app has no `i18n` section. */
function i18nOf(app: App, root: string): PageI18nOptions | undefined {
  let cfg: I18nConfig;
  try {
    cfg = app.get(CONFIG).section<I18nConfig>('i18n');
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return undefined;
    throw err;
  }
  return { loader: fileLoader(join(root, cfg.messagesDir)), sourceLocale: cfg.sourceLocale ?? cfg.defaultLocale ?? (cfg.locales[0] as string) };
}

/** The page routes of web app `name`: its own groups, and the groups with no app when it is the first served app. */
export function clientRoutesOf(routes: readonly PageRouteInfo[], name: string, { isDefault }: { isDefault: boolean }): ClientRoute[] {
  return routes
    .filter((r) => r.app === name || (r.app === undefined && isDefault))
    .map((r) => ({ path: r.path, page: r.page, locales: r.locales, ...(r.ssr === undefined ? {} : { ssr: r.ssr }) }));
}

async function importEntry(file: string): Promise<ServerEntryModule> {
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as ServerEntryModule;
}

async function readJson<T>(file: string): Promise<T | undefined> {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (cause) {
    throw new LaunchwrightError('client.ssr.manifest', `${file} does not hold valid JSON`, { cause, context: { file } });
  }
}

/** The renderer of a built bundle, or undefined when the bundle is absent and the app need not render. */
async function bundleTarget(b: BindContext, web: ResolvedApp, mini: boolean, ssr: ResolvedSsr, entryOpts: Omit<ServerEntryOptions, 'template' | 'ssr'>): Promise<Target | undefined> {
  const dirs = ssrOutDirs(web.name);
  const clientDir = join(b.root, mini ? dirs.miniClient : dirs.client);
  const serverFile = join(b.root, mini ? dirs.miniServer : dirs.server, SERVER_ENTRY_FILE);
  if (!existsSync(serverFile)) {
    if (!rendersDocuments(b.root, web, ssr)) return undefined;
    const fix = ssr.enabled ? `Run lw build ${web.name}, or set ssr: false on the app` : `Run lw build ${web.name}: its pages use the generated entries, so the server sends their documents also with ssr: false`;
    const message = `Web app ${web.name} renders its documents on the server, and its server bundle ${serverFile} is missing. ${fix}`;
    if (b.settings.missingBundle === 'skip') {
      b.app.get(LOGGER).warn('client.ssr.bundle_missing', { app: web.name, mini, file: serverFile });
      return undefined;
    }
    throw new LaunchwrightError('client.ssr.bundle_missing', message, { context: { app: web.name, mini, file: serverFile } });
  }
  const entry = await (b.opts.loadModule ?? importEntry)(serverFile);
  const templateFile = join(clientDir, 'index.html');
  const template = existsSync(templateFile) ? await readFile(templateFile, 'utf8') : FRAMEWORK_TEMPLATE;
  const manifest = await readJson<Record<string, ViteManifestChunk>>(join(clientDir, '.vite', 'manifest.json'));
  b.httpMiddleware.push(staticFiles({ dir: clientDir, ...(mini ? { prefix: entryOpts.base } : {}), exclude: BUNDLE_EXCLUDE }));
  const renderer = entry.createRenderer({ ...entryOpts, ssr, template, ...(manifest === undefined ? {} : { manifest }) });
  return { name: web.name, base: entryOpts.base, renderer };
}

/** `createDevSsr` of `@launchwrighthq/build`. Throws `client.ssr.dev_missing` when the package is not installed. */
async function devSsrFactory(opts: BindPageRenderersOptions): Promise<CreateDevSsr> {
  if (opts.createDevSsr !== undefined) return opts.createDevSsr;
  const name = '@launchwrighthq/build';
  const build = await optionalPeer<{ createDevSsr: CreateDevSsr }>(name, () => import(/* @vite-ignore */ name) as Promise<{ createDevSsr: CreateDevSsr }>);
  if (build === undefined) {
    throw new LaunchwrightError('client.ssr.dev_missing', `A dev process renders on the server through Vite, and ${name} is not installed. Add it as a dev dependency of the node app`, {
      context: { package: name },
    });
  }
  return build.createDevSsr;
}

/** A dynamic `import()` of this package: under a test runner it goes through the runner, so the app and the page share one copy of each package. */
function importHere(url: string): Promise<unknown> {
  return import(/* @vite-ignore */ url);
}

/**
 * The renderer of a dev process: Vite serves the modules, and each request loads the server entry
 * again. Vite starts when `serveNode` gives the HTTP server, so its hot updates use that server.
 * A request before that, such as one through `app.request()`, starts it with hot updates off.
 * A web app whose documents the server does not render (`rendersDocuments`) keeps its own dev process.
 */
async function devTarget(b: BindContext, web: ResolvedApp, mini: boolean, ssr: ResolvedSsr, entryOpts: Omit<ServerEntryOptions, 'template' | 'ssr'>): Promise<Target | undefined> {
  if (!rendersDocuments(b.root, web, ssr)) return undefined;
  const create = await devSsrFactory(b.opts);
  let started: Promise<DevSsrHandle> | undefined;
  const start = (httpServer?: Server): Promise<DevSsrHandle> => {
    started ??= create({ root: join(b.root, web.path), importExternal: importHere, ...(mini ? { mini: { mount: entryOpts.base } } : {}), ...(httpServer === undefined ? {} : { httpServer }) });
    return started;
  };
  b.serverHooks.push((server) => {
    start(server).catch((cause: unknown) => b.app.get(LOGGER).error('client.ssr.dev_failed', { app: web.name, mini, error: messageOf(cause) }));
  });
  b.devServers.push({ close: async () => void (started === undefined ? undefined : await (await started).close()) });
  b.nodeMiddleware.push((req, res, next) => {
    start().then((devSsr) => devSsr.middleware(req, res, next), next);
  });
  const renderer: PageRenderer = {
    async render(page, ctx) {
      const devSsr = await start();
      const entry = (await devSsr.loadServerEntry()) as ServerEntryModule;
      return entry.createRenderer({ ...entryOpts, ssr, template: (url) => devSsr.template(url) }).render(page, ctx);
    },
  };
  return { name: web.name, base: entryOpts.base, renderer };
}

/** The page route of a path below a Mini App mount. A Mini App path has no locale segment. */
function miniRoute(routes: readonly ClientRoute[], base: string, pathname: string): RouteMatch | undefined {
  try {
    return matchRoute(
      routes.map((r) => ({ ...r, locales: 'none' as const })),
      {},
      pathBelow(base, pathname),
    );
  } catch (err) {
    if (err instanceof URIError) return undefined;
    throw err;
  }
}

/**
 * Answers a GET under the Mini App mount whose rest of the path matches a page route, with the
 * Mini App renderer. Any other request goes on. With config `http.csrf` `true`, the document gets
 * the CSRF cookie as a page route does, so the first write after the `initData` exchange passes.
 * The document sends policy `csp`, which lets Telegram Web frame it.
 */
function miniDocuments(target: Target, routes: (ctx: RequestContext) => readonly ClientRoute[], csrfCookie: Middleware | undefined, csp: string): Middleware {
  return async (ctx, next) => {
    if ((ctx.req.method !== 'GET' && ctx.req.method !== 'HEAD') || !ctx.url.pathname.startsWith(target.base)) return next();
    const found = miniRoute(routes(ctx), target.base, ctx.url.pathname);
    if (found === undefined) return next();
    const route: RouteEntry = {
      kind: 'page',
      method: 'GET',
      path: found.route.path,
      page: found.route.page,
      groups: [],
      locales: 'none',
      middleware: [],
      basePrefix: target.base,
      app: target.name,
      ...(found.route.ssr === undefined ? {} : { ssr: found.route.ssr }),
    };
    ctx.params = found.params;
    const pageCtx = Object.create(ctx, { route: { value: route } }) as RequestContext;
    const render = (): Promise<Response> => target.renderer.render(found.route.page, pageCtx);
    const res = await (csrfCookie === undefined ? render() : csrfCookie(pageCtx, render));
    if (!res.headers.has('content-security-policy')) res.headers.set('content-security-policy', csp);
    return res;
  };
}

/** The folder of a plain Vite build, below the folder of the web app. */
const VITE_OUT_DIR = 'dist';

/**
 * Mounts the build of the first client-rendered web app of `served` at `/`: its files, and its
 * `index.html` for a navigation that no route answers. It mounts nothing when the server renders
 * the documents of a served app or of its Mini App (`rendersDocuments`), because that app owns `/`
 * and its 404 answer. The `images` step of `lw deploy` takes the same decision. The build is the
 * `client` folder of `lw build`, else `<web app>/dist`. The document gets the headers of a bound
 * `WEB_DOCUMENT_HEADERS`. A dev process mounts nothing: Vite serves the app there.
 */
function mountClientBuild(b: BindContext, served: readonly ResolvedApp[], rendered: readonly Target[]): void {
  const renders = (w: ResolvedApp): boolean => rendersDocuments(b.root, w, w.ssr) || (w.miniApp !== undefined && rendersDocuments(b.root, w, w.miniApp.ssr));
  if (rendered.length > 0 || served.some(renders)) return;
  const web = served[0];
  if (web === undefined) return;
  const dirs = [join(b.root, ssrOutDirs(web.name).client), join(b.root, web.path, VITE_OUT_DIR)];
  const dir = dirs.find((d) => existsSync(join(d, 'index.html')));
  if (dir === undefined) {
    b.app.get(LOGGER).info('client.web_build.missing', { app: web.name, dirs });
    return;
  }
  // Read at the first answer of each document version: a project may bind the token after this provider boots.
  const headers = (html: string): Record<string, string> => (b.app.has(WEB_DOCUMENT_HEADERS) ? b.app.get(WEB_DOCUMENT_HEADERS)(html) : {});
  b.httpMiddleware.push(staticFiles({ dir, exclude: BUNDLE_EXCLUDE, fallback: { headers } }));
}

/** One `PAGE_RENDERER` for the served web apps: the route's `app`, else the first served app, picks the renderer. */
function compositeRenderer(targets: readonly Target[]): PageRenderer {
  const byName = new Map(targets.map((t) => [t.name, t]));
  const first = targets[0] as Target;
  return {
    render(page, ctx) {
      const name = ctx.route?.app ?? first.name;
      const target = byName.get(name);
      if (target === undefined) {
        throw new LaunchwrightError('client.ssr.app_unknown', `Page "${page}" belongs to web app ${name}, which this node app does not render. Rendered apps: ${[...byName.keys()].join(', ')}`, {
          context: { page, app: name },
        });
      }
      return target.renderer.render(page, ctx);
    },
  };
}

/**
 * Binds `PAGE_RENDERER` for the web apps that this node app serves, unless the project bound one
 * or the process does not run `web`.
 * A web app with SSR on, or with a server bundle, gets a renderer: from `dist/<app>/server` with
 * the static files of `dist/<app>/client`. In a dev process, each web app whose documents the
 * server renders (`rendersDocuments`) gets one from Vite. Its Mini App renders
 * under the mount. A missing bundle of an app with SSR on throws `client.ssr.bundle_missing`, or
 * logs it at warn with config `client.ssr.missingBundle` `skip`. When no served app renders on the
 * server, the first client-rendered app gets its build at `/` (`mountClientBuild`). Returns the
 * Vite servers of a dev process, which the caller closes.
 */
export async function bindPageRenderers(app: App, opts: BindPageRenderersOptions = {}): Promise<DevServers> {
  const b: BindContext = {
    app,
    root: opts.root ?? projectRoot(process.cwd()),
    settings: app.get(CONFIG).section<ClientConfig>('client').ssr,
    payloadKb: payloadKbOf(app),
    opts,
    devServers: [],
    nodeMiddleware: [],
    httpMiddleware: [],
    serverHooks: [],
  };
  const devServers: DevServers = { close: async () => void (await Promise.all(b.devServers.map((s) => s.close()))) };
  if (app.has(PAGE_RENDERER) || !app.runs('web')) return devServers;
  const running = app.get(RUNNING_APP);
  const make = running.dev ? devTarget : bundleTarget;
  const i18n = i18nOf(app, b.root);
  const targets: Target[] = [];
  const minis: Array<{ target: Target; routes: (ctx: RequestContext) => readonly ClientRoute[] }> = [];
  const served = servedWebApps(storeApps(app.get(CONFIG)), running.name);
  for (const web of served) {
    // Read per request: the route tables exist once `buildHonoApp` ran, after boot.
    const routes = (ctx: RequestContext): ClientRoute[] => clientRoutesOf(pageRoutesOf(ctx.get(APP)), web.name, { isDefault: (targets[0]?.name ?? web.name) === web.name });
    const shared = { appName: web.name, dev: running.dev, payloadKb: b.payloadKb, routes, ...(i18n === undefined ? {} : { i18n }) };
    const target = await make(b, web, false, web.ssr ?? { enabled: true, stream: true }, { ...shared, base: '/' });
    if (target !== undefined) targets.push(target);
    if (web.miniApp === undefined) continue;
    const mini = await make(b, web, true, web.miniApp.ssr, { ...shared, base: web.miniApp.mount, mini: true, miniSdk: b.settings.miniSdk });
    if (mini !== undefined) minis.push({ target: mini, routes });
  }
  if (targets.length > 0) app.instance(PAGE_RENDERER, compositeRenderer(targets));
  const http = app.get(CONFIG).section<HttpConfig>('http');
  const csrfCookie = http.csrf === true ? csrf() : undefined;
  const csp = withFrameAncestors((http.securityHeaders ?? securityHeadersConfig.parse({})).contentSecurityPolicy, TELEGRAM_FRAME_ANCESTORS);
  b.httpMiddleware.push(...minis.map((m) => miniDocuments(m.target, m.routes, csrfCookie, csp)));
  if (!running.dev) mountClientBuild(b, served, targets);
  if (b.httpMiddleware.length > 0) app.instance(HTTP_MIDDLEWARE, [...(app.has(HTTP_MIDDLEWARE) ? app.get(HTTP_MIDDLEWARE) : []), ...b.httpMiddleware]);
  if (b.nodeMiddleware.length > 0) app.instance(NODE_MIDDLEWARE, [...(app.has(NODE_MIDDLEWARE) ? app.get(NODE_MIDDLEWARE) : []), ...b.nodeMiddleware]);
  if (b.serverHooks.length > 0) app.instance(NODE_SERVER_HOOKS, [...(app.has(NODE_SERVER_HOOKS) ? app.get(NODE_SERVER_HOOKS) : []), ...b.serverHooks]);
  return devServers;
}
