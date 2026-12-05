// The page renderer of the server: it implements `PageRenderer` of `http`. It finds the page of
// the route, decides whether the server renders it, runs `load`, fills the document template and
// streams the markup of the UI adapter with the page payload for hydration.
import { inProcessFetch, isCrawler, LOCALE_RESOLVER, PAGE_HEAD, type PageRenderer, pageRoutesOf, type RequestContext } from '@launchwrighthq/http';
import { createLocaleRegistry, type LocaleRegistry } from '@launchwrighthq/i18n';
import { APP, CLOCK, escapeHtml, LaunchwrightError, LOGGER, messageOf, type ResolvedSsr } from '@launchwrighthq/kernel';
import { CLIENT_SETTINGS, CLIENT_SSR_METRICS } from '../tokens.mts';
import { type ClientRoute, headHtml, inlineScript, mergeHead, nonceAttr, type PageContent, type PagePayload, PAYLOAD_ID, ROOT_ID, serializeJson } from './document.mts';
import { type CatalogCache, type CatalogPayload, createCatalogCache, type PageI18nOptions, type Translate } from './i18n.mts';
import { collectedCookies, inProcessApi } from './in-process-api.mts';
import { TELEGRAM_SDK_URL } from './mini-app.mts';
import { type HeadTags, type PageMap, type PageModule, PageSignal, resolvePage, type RootModule, runLoader } from './page.mts';
import { runInRequestScope } from './request-scope.mts';
import { MOBILE_HINT, serverFacts } from './server-facts.mts';
import { hasTelegramThemeScript, TELEGRAM_THEME_SCRIPT_ID, telegramThemeScript } from './telegram.mts';
import { type DocumentTemplate, type FilledTemplate, fillTemplate, FRAMEWORK_TEMPLATE, splitTemplate } from './template.mts';

/** The URLs of the client build that a page loads. */
export interface DocumentAssets {
  /** Module scripts: the client entry. */
  scripts?: readonly string[];
  styles?: readonly string[];
  /** `modulepreload` links. */
  preloads?: readonly string[];
}

/** What a UI adapter renders: root, the router and the content that `payload.content` names. */
export interface ShellProps<C> {
  payload: PagePayload;
  page: PageModule<C>;
  pages: PageMap<C>;
  root?: RootModule<C>;
  t: Translate;
  url: URL;
  /** The API client of the request, for a `load` that runs during the render. */
  api?: unknown;
}

export interface StreamOptions {
  nonce?: string;
  /** True: the stream ends after every Suspense boundary resolves (a crawler, or `ssr.stream` false). */
  complete: boolean;
}

/** One UI library: Solid or React. */
export interface StreamAdapter<C> {
  readonly library: 'solid' | 'react';
  stream(shell: ShellProps<C>, opts: StreamOptions): Promise<ReadableStream<Uint8Array>>;
  /** HTML for the end of `<head>`, for example the Solid hydration script. */
  headHtml?(opts: { nonce?: string }): string;
}

export interface PageRendererOptions<C, Api = any> {
  /** The pages by the page name of the route table. */
  pages: PageMap<C>;
  /** `src/root.tsx`: the wrapper, the 404 page, the error page and `createApi`. */
  root?: RootModule<C>;
  /** The SSR switch of the app. Default: on, streamed. A page export and a route group win over it. */
  ssr?: ResolvedSsr;
  /** A dev process: a render error sends the stack page by default. */
  dev?: boolean;
  /** The document template with the three `ssr` markers, or a function of the request path. Default: `FRAMEWORK_TEMPLATE`. */
  template?: string | ((url: string) => Promise<string>);
  /** The Vite manifest of the client build. It gives the entry, the page stylesheets and the preloads. */
  manifest?: Readonly<Record<string, ViteManifestChunk>>;
  /** The manifest key of each page file, by page name. */
  pageFiles?: Readonly<Record<string, string>>;
  /** Fixed assets of a page. They replace the assets of `manifest`. */
  assets?: DocumentAssets | ((page: string) => DocumentAssets);
  /** The URL base of the assets and the client router: `/`, or the Mini App mount. */
  base?: string;
  /** A Telegram Mini App document: the SDK and the theme script come first in `<head>`. */
  mini?: boolean;
  /** False leaves the Telegram SDK script out of a Mini App document. Default true. */
  miniSdk?: boolean;
  /** The API client of `load` on the server. Default: `root.createApi` over the in-process fetch of the app. */
  api?: (ctx: RequestContext) => Api;
  /** The page routes for the client router. Default: every page route of the app. */
  routes?: (ctx: RequestContext) => readonly ClientRoute[];
  /** Loads the catalogs of a page and puts them into the document. */
  i18n?: PageI18nOptions;
  /** Inline scripts at the start of `<head>`, before first paint. */
  headScripts?: readonly string[] | ((ctx: RequestContext) => readonly string[]);
  /** Head tags of every page. `PAGE_HEAD` tags and then the tags of the page win over them. */
  head?: HeadTags | ((ctx: RequestContext) => HeadTags);
  /** The text direction of a locale. Default: the locale registry of `i18n`. */
  dir?: (locale: string) => 'ltr' | 'rtl';
  /** The CSP nonce of the request. Default: the string in `ctx.vars` `cspNonce`. */
  nonce?: (ctx: RequestContext) => string | undefined;
  /** The page of a 4xx or 500 status when root has no `notFound` or `error` page. Default: a short HTML page. */
  errorPage?: (status: number, ctx: RequestContext) => Response | Promise<Response>;
  /** A payload above this many KB logs `client.ssr.payload_large`. Default 64. */
  payloadKb?: number;
  /** The most `modulepreload` links of a document. Default 5. */
  maxPreloads?: number;
}

/** One entry of the Vite build manifest (`build.manifest: true`). */
export interface ViteManifestChunk {
  file: string;
  src?: string;
  css?: string[];
  imports?: string[];
  dynamicImports?: string[];
  isEntry?: boolean;
  isDynamicEntry?: boolean;
}

type Manifest = Readonly<Record<string, ViteManifestChunk>>;

const DEFAULT_SSR: ResolvedSsr = { enabled: true, stream: true };
const DEFAULT_PAYLOAD_KB = 64;
const DEFAULT_MAX_PRELOADS = 5;
const ENCODER = new TextEncoder();

/** The headers of every document response. */
export const DOCUMENT_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  vary: 'cookie, accept-language',
  'x-lw-ssr': '1',
  'accept-ch': MOBILE_HINT,
};

/** The files and the stylesheets of `keys` and of every chunk that they import statically, in walk order. */
function walkChunks(manifest: Manifest, keys: readonly string[], seen: Set<string>): { files: string[]; styles: string[] } {
  const files: string[] = [];
  const styles: string[] = [];
  const walk = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = manifest[key];
    if (chunk === undefined) return;
    files.push(chunk.file);
    styles.push(...(chunk.css ?? []));
    for (const next of chunk.imports ?? []) walk(next);
  };
  for (const key of keys) walk(key);
  return { files, styles };
}

/**
 * The assets of a client entry from the Vite build manifest (`.vite/manifest.json`). The entry
 * is the source path, for example `src/entry-client.tsx`. Throws `client.assets.entry` when the
 * manifest has no such entry.
 */
export function assetsFromManifest(manifest: Manifest, entry: string, base = '/'): DocumentAssets {
  const chunk = manifest[entry];
  if (chunk === undefined) {
    throw new LaunchwrightError('client.assets.entry', `The Vite manifest has no entry "${entry}". Entries: ${Object.keys(manifest).join(', ')}`, { context: { entry } });
  }
  const url = (file: string): string => `${base}${file}`;
  const deps = walkChunks(manifest, chunk.imports ?? [], new Set([entry]));
  return { scripts: [url(chunk.file)], styles: [...new Set([...(chunk.css ?? []), ...deps.styles])].map(url), preloads: [...new Set(deps.files)].map(url) };
}

/**
 * The assets of one page from the manifest: the script of each entry, every stylesheet of the
 * entries and of the page module graph, and preloads of the page chunk and the imports, at most
 * `maxPreloads`. A URL that the template already names is left out.
 */
export function pageAssets(manifest: Manifest, opts: { pageKey?: string; base: string; maxPreloads: number; template: string }): DocumentAssets {
  const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry === true);
  const seen = new Set(entries.map(([key]) => key));
  const page = opts.pageKey === undefined ? { files: [], styles: [] } : walkChunks(manifest, [opts.pageKey], seen);
  const shared = walkChunks(
    manifest,
    entries.flatMap(([, chunk]) => chunk.imports ?? []),
    seen,
  );
  const fresh = (files: readonly string[]): string[] => [...new Set(files.map((file) => `${opts.base}${file}`))].filter((url) => !opts.template.includes(`"${url}"`));
  return {
    scripts: fresh(entries.map(([, chunk]) => chunk.file)),
    styles: fresh([...entries.flatMap(([, chunk]) => chunk.css ?? []), ...shared.styles, ...page.styles]),
    preloads: fresh([...page.files, ...shared.files]).slice(0, opts.maxPreloads),
  };
}

const STATUS_TEXT: Record<number, string> = { 400: 'Bad request', 401: 'Sign-in required', 403: 'Forbidden', 404: 'Not found', 410: 'Gone', 500: 'Server error' };

function defaultErrorPage(status: number): Response {
  const text = STATUS_TEXT[status] ?? 'Error';
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><title>${text}</title></head><body><h1>${text}</h1></body></html>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

/** The page of a render error in dev: the page name and the escaped stack. */
function stackPage(page: string, err: unknown): Response {
  const stack = err instanceof Error ? (err.stack ?? err.message) : messageOf(err);
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><title>Render error</title></head><body><h1>The server render of page "${escapeHtml(page)}" failed</h1><pre>${escapeHtml(stack)}</pre></body></html>`,
    { status: 500, headers: DOCUMENT_HEADERS },
  );
}

/** A 4xx status of a loader failure: a `PageSignal`, or an API refusal with a `status`. */
function failureStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

/** What the page slot holds and the status of the document. */
interface Outcome {
  content: PageContent;
  status: number;
  ssr: boolean;
  data: unknown;
}

/** The body: the document up to the body marker, the app markup, the payload, then the rest. */
function documentStream(
  beforeBody: string,
  first: Uint8Array | undefined,
  reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
  afterBody: string,
  onEnd: (err?: unknown) => void,
): ReadableStream<Uint8Array> {
  const queue: Array<string | Uint8Array> = [`${beforeBody}<div id="${ROOT_ID}">`, ...(first === undefined ? [] : [first])];
  let done = reader === undefined;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = queue.shift();
      if (next !== undefined) {
        controller.enqueue(typeof next === 'string' ? ENCODER.encode(next) : next);
        return;
      }
      if (!done && reader !== undefined) {
        try {
          const chunk = await reader.read();
          if (!chunk.done) {
            controller.enqueue(chunk.value);
            return;
          }
        } catch (err) {
          onEnd(err);
          controller.error(err);
          return;
        }
        done = true;
      }
      controller.enqueue(ENCODER.encode(`</div>${afterBody}`));
      onEnd();
      controller.close();
    },
    async cancel(reason) {
      await reader?.cancel(reason);
    },
  });
}

/** The default CSP nonce: the string that a project middleware put into `ctx.vars` as `cspNonce`. */
function varsNonce(ctx: RequestContext): string | undefined {
  const value = ctx.vars.get('cspNonce');
  return typeof value === 'string' ? value : undefined;
}

/** The page routes of the app for the client router. */
function allPageRoutes(ctx: RequestContext): ClientRoute[] {
  return pageRoutesOf(ctx.get(APP)).map((r) => ({ path: r.path, page: r.page, locales: r.locales, ...(r.ssr === undefined ? {} : { ssr: r.ssr }) }));
}

/** The path segment of each supported locale. */
function localeSegments(ctx: RequestContext): Record<string, string> {
  if (!ctx.container.has(LOCALE_RESOLVER)) return {};
  const resolver = ctx.get(LOCALE_RESOLVER);
  return Object.fromEntries(resolver.supported.map((locale) => [locale, resolver.segment(locale)]));
}

/** The head of `PAGE_HEAD` for a page, or no tags when nothing binds it. */
async function serviceHead(ctx: RequestContext, page: string, data: unknown): Promise<HeadTags> {
  if (!ctx.container.has(PAGE_HEAD)) return {};
  return ctx.get(PAGE_HEAD)({ page, ctx, data });
}

/** The facts of one request render that the steps after `load` share. */
interface RenderRequest<C> {
  page: string;
  mod: PageModule<C>;
  ctx: RequestContext;
  t: Translate;
  nonce: string | undefined;
  template: DocumentTemplate;
  payload: PagePayload;
  tags: HeadTags;
  started: number;
}

/** Runs `load` when the server renders the page, and maps each loader failure to its document. */
async function loadPage<C>(opts: PageRendererOptions<C>, enabled: boolean, page: string, mod: PageModule<C>, ctx: RequestContext): Promise<Outcome | Response> {
  const on = mod.ssr ?? ctx.route?.ssr ?? enabled;
  if (!on) return { content: 'fallback', status: 200, ssr: false, data: undefined };
  try {
    const api = mod.load === undefined ? undefined : (opts.api?.(ctx) ?? inProcessApi(ctx, inProcessFetch(ctx.get(APP)), opts.root));
    const data = await runLoader(mod as PageModule<unknown>, { api, locale: ctx.locale, params: ctx.params, query: ctx.query, url: ctx.url, request: ctx.req, mini: opts.mini === true });
    return { content: 'page', status: 200, ssr: true, data };
  } catch (err) {
    if (err instanceof PageSignal && err.location !== undefined) {
      return new Response(null, { status: err.status, headers: { location: err.location, 'cache-control': 'private, no-store' } });
    }
    const status = failureStatus(err);
    if (status === 404) return { content: 'not-found', status, ssr: true, data: undefined };
    if (status !== undefined) return { content: 'error', status, ssr: true, data: undefined };
    ctx.get(LOGGER).error('client.ssr.load_failed', { page, path: ctx.url.pathname, error: messageOf(err) });
    return { content: 'error', status: 500, ssr: true, data: undefined };
  }
}

/** The head tags of the document: the option, then `PAGE_HEAD`, then the page's own `head()`. */
async function headTags<C>(opts: PageRendererOptions<C>, page: string, mod: PageModule<C>, outcome: Outcome, t: Translate, ctx: RequestContext): Promise<HeadTags> {
  const own = typeof opts.head === 'function' ? opts.head(ctx) : (opts.head ?? {});
  if (outcome.content !== 'page' && outcome.content !== 'fallback') return own;
  const service = mergeHead(own, await serviceHead(ctx, page, outcome.data));
  if (outcome.content !== 'page' || mod.head === undefined) return service;
  return mergeHead(service, mod.head({ data: outcome.data, t, locale: ctx.locale, params: ctx.params, query: ctx.query, url: ctx.url }));
}

/** The Telegram SDK and theme scripts of a Mini App, unless the template holds them (by SDK URL and by theme script id), then the `headScripts` option. */
function headStart<C>(opts: PageRendererOptions<C>, ctx: RequestContext, template: DocumentTemplate, nonce: string | undefined): string {
  const out: string[] = [];
  if (opts.mini === true) {
    if (opts.miniSdk !== false && !template.source.includes(TELEGRAM_SDK_URL)) out.push(`<script src="${TELEGRAM_SDK_URL}"${nonceAttr(nonce)}></script>`);
    if (!hasTelegramThemeScript(template.source)) out.push(inlineScript(telegramThemeScript(), nonce, TELEGRAM_THEME_SCRIPT_ID));
  }
  const scripts = typeof opts.headScripts === 'function' ? opts.headScripts(ctx) : (opts.headScripts ?? []);
  return [...out, ...scripts.map((code) => inlineScript(code, nonce))].join('');
}

/** The payload of a request: the outcome of `load`, the facts, the routes and the locale data. */
function requestPayload<C>(opts: PageRendererOptions<C>, page: string, ctx: RequestContext, outcome: Outcome, prepared: { payload: CatalogPayload } | undefined, now: number): PagePayload {
  const settings = ctx.container.has(CLIENT_SETTINGS) ? ctx.get(CLIENT_SETTINGS) : undefined;
  return {
    page,
    ssr: outcome.ssr,
    data: outcome.data,
    locale: ctx.locale,
    params: ctx.params,
    query: ctx.query,
    path: ctx.url.pathname,
    ...(prepared !== undefined ? { i18n: prepared.payload } : {}),
    ...(settings !== undefined ? { settings } : {}),
    facts: serverFacts(ctx.req, now, { mini: opts.mini === true }),
    routes: opts.routes?.(ctx) ?? allPageRoutes(ctx),
    segments: localeSegments(ctx),
    base: opts.base ?? '/',
    ...(opts.mini === true ? { mini: true } : {}),
    content: outcome.content,
    ...(outcome.status === 200 ? {} : { status: outcome.status }),
  };
}

/** The assets of a page: the `assets` option, else the files of the build manifest. */
function documentAssets<C>(opts: PageRendererOptions<C>, page: string, template: DocumentTemplate): DocumentAssets {
  if (opts.assets !== undefined) return typeof opts.assets === 'function' ? opts.assets(page) : opts.assets;
  if (opts.manifest === undefined) return {};
  const pageKey = opts.pageFiles?.[page];
  return pageAssets(opts.manifest, { ...(pageKey === undefined ? {} : { pageKey }), base: opts.base ?? '/', maxPreloads: opts.maxPreloads ?? DEFAULT_MAX_PRELOADS, template: template.source });
}

/** The template around the body marker, with the head, the assets and the scripts of the page. */
function fillDocument<C>(adapter: StreamAdapter<C>, opts: PageRendererOptions<C>, dirOf: (locale: string) => string, r: RenderRequest<C>, withAdapterScript: boolean): FilledTemplate {
  const { ctx, nonce } = r;
  const assets = documentAssets(opts, r.page, r.template);
  const theme = r.payload.facts.theme;
  return fillTemplate(r.template, {
    htmlAttrs: { lang: ctx.locale, dir: dirOf(ctx.locale), ...(theme === undefined ? {} : { 'data-theme': theme }) },
    headStart: headStart(opts, ctx, r.template, nonce),
    head: [
      headHtml(r.tags, nonce),
      ...(assets.styles ?? []).map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
      ...(assets.preloads ?? []).map((href) => `<link rel="modulepreload" href="${escapeHtml(href)}">`),
      withAdapterScript ? (adapter.headHtml?.(nonce === undefined ? {} : { nonce }) ?? '') : '',
    ].join(''),
    scripts: (assets.scripts ?? []).map((src) => `<script type="module" src="${escapeHtml(src)}"${nonceAttr(nonce)}></script>`).join(''),
  });
}

/**
 * The page renderer of one UI library. Bind it as `PAGE_RENDERER` of `http`.
 *
 * A page renders on the server when `page.ssr ?? route.ssr ?? ssr.enabled` is true. A page with
 * false gets the document with root and its `fallback` export. `redirect()` gives its status and
 * `Location` with no body. `notFound()` renders root's `notFound` page with 404. A failed `load`
 * renders root's `error` page with 500 and logs `client.ssr.load_failed`. A render that throws
 * before the first byte logs `client.ssr.failed` and sends 500 with the client-rendered document
 * (`ssr.fallback` `shell`) or, in dev, the stack page (`error`).
 */
export function createPageRenderer<C, Api = any>(adapter: StreamAdapter<C>, opts: PageRendererOptions<C, Api>): PageRenderer {
  const catalogs: CatalogCache | undefined = opts.i18n === undefined ? undefined : createCatalogCache(opts.i18n);
  let registry: LocaleRegistry | undefined;
  const dirOf = opts.dir ?? ((locale: string) => (registry ??= createLocaleRegistry()).dir(locale));
  const errorPage = opts.errorPage ?? ((status: number) => defaultErrorPage(status));
  const ssr = opts.ssr ?? DEFAULT_SSR;
  const fallback = ssr.fallback ?? (opts.dev === true ? 'error' : 'shell');
  const fixed: DocumentTemplate | undefined = typeof opts.template === 'function' ? undefined : splitTemplate(opts.template ?? FRAMEWORK_TEMPLATE);
  const payloadLimit = (opts.payloadKb ?? DEFAULT_PAYLOAD_KB) * 1024;

  const templateOf = async (ctx: RequestContext): Promise<DocumentTemplate> =>
    fixed ?? splitTemplate(await (opts.template as (url: string) => Promise<string>)(`${ctx.url.pathname}${ctx.url.search}`));

  const fill = (r: RenderRequest<C>, withAdapterScript: boolean): FilledTemplate => fillDocument(adapter, opts, dirOf, r, withAdapterScript);

  /** The document after a render error: the client-rendered shell, the stack page in dev, or the 500 page. */
  const failedRender = (r: RenderRequest<C>, err: unknown): Response | Promise<Response> => {
    r.ctx.get(LOGGER).error('client.ssr.failed', { page: r.page, path: r.ctx.url.pathname, error: messageOf(err) });
    if (fallback === 'error') return opts.dev === true ? stackPage(r.page, err) : errorPage(500, r.ctx);
    const payload: PagePayload = { ...r.payload, ssr: false, data: undefined, content: 'page', status: 500 };
    const filled = fill({ ...r, payload }, false);
    const body = documentStream(filled.beforeBody, undefined, undefined, `${payloadScript(serializeJson(payload), r.nonce)}${filled.afterBody}`, () => undefined);
    return documentResponse(body, 500, r.ctx.locale);
  };

  /** Streams the adapter markup. The first chunk is read before the response exists, so a render error still sets the status. */
  const streamPage = async (r: RenderRequest<C>, status: number): Promise<Response> => {
    const { ctx, page } = r;
    const shell: ShellProps<C> = { payload: r.payload, page: r.mod, pages: opts.pages, ...(opts.root === undefined ? {} : { root: opts.root }), t: r.t, url: ctx.url };
    const complete = !ssr.stream || isCrawler(ctx.req.headers.get('user-agent'));
    let reader: ReadableStreamDefaultReader<Uint8Array>;
    let first: ReadableStreamReadResult<Uint8Array>;
    try {
      reader = (await adapter.stream(shell, { ...(r.nonce === undefined ? {} : { nonce: r.nonce }), complete })).getReader();
      first = await reader.read();
    } catch (err) {
      return failedRender(r, err);
    }
    const json = serializeJson(r.payload);
    const payloadBytes = ENCODER.encode(json).byteLength;
    const log = ctx.get(LOGGER);
    if (payloadBytes > payloadLimit) log.warn('client.ssr.payload_large', { page, path: ctx.url.pathname, bytes: payloadBytes, limitBytes: payloadLimit });
    const metrics = ctx.container.has(CLIENT_SSR_METRICS) ? ctx.get(CLIENT_SSR_METRICS) : undefined;
    const clock = ctx.get(CLOCK);
    const onEnd = (err?: unknown): void => {
      if (err === undefined) metrics?.render({ page, durationMs: clock.now() - r.started, payloadBytes });
      else log.error('client.ssr.failed', { page, path: ctx.url.pathname, error: messageOf(err), stage: 'stream' });
    };
    const filled = fill(r, true);
    const body = documentStream(filled.beforeBody, first.done ? undefined : first.value, first.done ? undefined : reader, `${payloadScript(json, r.nonce)}${filled.afterBody}`, onEnd);
    return documentResponse(body, status, ctx.locale);
  };

  const render = async (page: string, ctx: RequestContext): Promise<Response> => {
    const started = ctx.get(CLOCK).now();
    const mod: PageModule<C> = await resolvePage(opts.pages, page);
    const prepared = catalogs === undefined ? undefined : await catalogs.prepare(ctx.locale, mod.namespaces ?? []);
    const t: Translate = prepared?.t ?? ((key) => key);
    const outcome = await loadPage(opts, ssr.enabled, page, mod, ctx);
    if (outcome instanceof Response) return outcome;
    const rootPage = outcome.content === 'not-found' ? opts.root?.notFound : outcome.content === 'error' ? opts.root?.error : undefined;
    if ((outcome.content === 'not-found' || outcome.content === 'error') && rootPage === undefined) return errorPage(outcome.status, ctx);
    const r: RenderRequest<C> = {
      page,
      mod,
      ctx,
      t,
      nonce: opts.nonce?.(ctx) ?? varsNonce(ctx),
      template: await templateOf(ctx),
      payload: requestPayload(opts, page, ctx, outcome, prepared, started),
      tags: await headTags(opts, page, mod, outcome, t, ctx),
      started,
    };
    return streamPage(r, outcome.status);
  };

  return {
    render: (page, ctx) =>
      runInRequestScope(async () => {
        const res = await render(page, ctx);
        for (const cookie of collectedCookies()) res.headers.append('set-cookie', cookie);
        return res;
      }),
  };
}

/** The payload element of the document. */
function payloadScript(json: string, nonce: string | undefined): string {
  return `<script type="application/json" id="${PAYLOAD_ID}"${nonceAttr(nonce)}>${json}</script>`;
}

/** A document response with the document headers. */
function documentResponse(body: ReadableStream<Uint8Array>, status: number, locale: string): Response {
  return new Response(body, { status, headers: { ...DOCUMENT_HEADERS, 'content-language': locale } });
}
