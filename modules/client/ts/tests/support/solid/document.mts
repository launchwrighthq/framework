// A page document for the adapter tests of both libraries: the payload of a request and the
// markup of a stream adapter, in the shape that the page renderer writes. It runs `load` as the
// renderer does: a page with `ssr` false gets its fallback, `notFound()` the 404 page.
import type { ServerFacts } from '@launchwrighthq/ui';
import { type ClientRoute, headHtml, type PageContent, type PagePayload, PAYLOAD_ID, ROOT_ID, serializeJson } from '../../../src/services/document.mts';
import { type HeadTags, type PageMap, PageSignal, resolvePage, type RootModule, runLoader } from '../../../src/services/page.mts';
import type { ShellProps, StreamAdapter } from '../../../src/services/renderer.mts';
import { matchRoute, pathBelow } from '../../../src/services/router.mts';

/** The facts of every test request: noon UTC of a fixed day, on a desktop. */
export const FACTS: ServerFacts = { now: Date.UTC(2026, 11, 2, 12, 0, 0), timeZone: 'UTC', viewport: 'desktop' };

/** The page routes of the test pages of both libraries. */
export const ROUTES: readonly ClientRoute[] = [
  { path: '/', page: 'home', locales: 'none' },
  { path: '/discover', page: 'discover', locales: 'none' },
  { path: '/u/:id', page: 'profile', locales: 'none' },
  { path: '/clock', page: 'clock', locales: 'none' },
  { path: '/structure', page: 'structure', locales: 'none' },
  { path: '/camera', page: 'camera', locales: 'none' },
  { path: '/chat', page: 'chat', locales: 'none' },
  { path: '/slow', page: 'slow', locales: 'none' },
  { path: '/old', page: 'old', locales: 'none' },
  { path: '/gone', page: 'gone', locales: 'none' },
  { path: '/mini', page: 'mini', locales: 'none' },
  { path: '/facts', page: 'facts', locales: 'none' },
];

export interface DocumentOptions<C> {
  adapter: StreamAdapter<C>;
  pages: PageMap<C>;
  root?: RootModule<C>;
  routes: readonly ClientRoute[];
  /** The API of `load` on the server. */
  api?: unknown;
  facts?: Partial<ServerFacts>;
  /** Wait for every Suspense boundary, as for a crawler. Default false: the stream of a reader. */
  complete?: boolean;
  mini?: boolean;
  /** The mount of the documents, for example the Mini App mount `/tg/`. Default `/`. */
  base?: string;
}

/** The shell that the renderer gives the adapter for a path, after `load`. */
export interface PageShell<C> {
  shell: ShellProps<C>;
  status: number;
  tags: HeadTags;
}

export interface PageDocument {
  status: number;
  html: string;
  payload: PagePayload;
}

/** The outcome of `load` on the server. */
async function serverLoad(run: () => Promise<unknown>): Promise<{ content: PageContent; status: number; data?: unknown }> {
  try {
    return { content: 'page', status: 200, data: await run() };
  } catch (err) {
    if (err instanceof PageSignal && err.status === 404) return { content: 'not-found', status: 404 };
    if (err instanceof PageSignal) throw err;
    return { content: 'error', status: 500 };
  }
}

/** The shell of `path`. A path outside `routes` throws, as does a `redirect()` of `load`. */
export async function pageShell<C>(path: string, opts: DocumentOptions<C>): Promise<PageShell<C>> {
  const url = new URL(path, 'http://localhost');
  const base = opts.base ?? '/';
  const match = matchRoute(opts.routes, { en: 'en' }, pathBelow(base, url.pathname));
  if (match === undefined) throw new Error(`no test route for ${path}`);
  const mod = await resolvePage(opts.pages, match.route.page);
  const query = Object.fromEntries(url.searchParams);
  const ssr = mod.ssr !== false && match.route.ssr !== false;
  const outcome = ssr
    ? await serverLoad(() => runLoader(mod as never, { api: opts.api, locale: 'en', params: match.params, query, url, mini: opts.mini === true }))
    : { content: 'fallback' as const, status: 200, data: undefined };
  const payload: PagePayload = {
    page: match.route.page,
    ssr,
    data: outcome.data,
    locale: 'en',
    params: match.params,
    query,
    path: url.pathname,
    facts: { ...FACTS, ...opts.facts },
    routes: opts.routes,
    segments: { en: 'en' },
    base,
    content: outcome.content,
    ...(outcome.status === 200 ? {} : { status: outcome.status }),
    ...(opts.mini === true ? { mini: true } : {}),
  };
  const t = (key: string): string => key;
  const tags = outcome.content === 'page' && mod.head !== undefined ? mod.head({ data: outcome.data, t, locale: 'en', params: match.params, query, url }) : {};
  return { shell: { payload, page: mod, pages: opts.pages, ...(opts.root === undefined ? {} : { root: opts.root }), t, url }, status: outcome.status, tags };
}

/** The server document of `path`, with the markup of the adapter. */
export async function pageDocument<C>(path: string, opts: DocumentOptions<C>): Promise<PageDocument> {
  const { shell, status, tags } = await pageShell(path, opts);
  const stream = await opts.adapter.stream(shell, { complete: opts.complete ?? false });
  const body = await new Response(stream).text();
  const html = [
    `<!doctype html><html lang="en"><head><meta charset="utf-8">${headHtml(tags)}${opts.adapter.headHtml?.({}) ?? ''}</head>`,
    `<body><div id="${ROOT_ID}">${body}</div><script type="application/json" id="${PAYLOAD_ID}">${serializeJson(shell.payload)}</script></body></html>`,
  ].join('');
  return { status, html, payload: shell.payload };
}
