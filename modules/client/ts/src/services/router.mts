// The UI-free part of the client router: route matching on the route table of the payload, the
// load step of a navigation, the head writer, link interception and scroll memory. The Solid and
// the React adapter put a router of their library around these steps.
import { createApiClient } from './api.mts';
import { type ClientRoute, mergeHead, type PageContent, type PagePayload } from './document.mts';
import type { FetchFn } from './fetch.mts';
import type { ClientI18n, Translate } from './i18n.mts';
import { type HeadTags, type PageMap, type PageModule, type PageProps, PageSignal, type RawApi, resolvePage, type RootModule, runLoader } from './page.mts';
import type { ReleaseWatch } from './release.mts';

/**
 * The API client that `load` gets in the browser: `root.createApi` through `createApiClient`, with
 * the locale as `Accept-Language`, else a `RawApi` over `fetch`. Each answer goes to `release`.
 */
export function browserApi(root: Pick<RootModule, 'createApi'> | undefined, opts: { locale: string; release?: ReleaseWatch; fetch?: FetchFn }): unknown {
  const fetch: FetchFn = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const create = root?.createApi;
  if (create !== undefined) return createApiClient({ create, fetch, locale: () => opts.locale, ...(opts.release === undefined ? {} : { release: opts.release }) });
  const raw: RawApi = {
    fetch: async (path, init) => {
      const res = await fetch(path, init ?? {});
      opts.release?.observeResponse(res);
      return res;
    },
  };
  return raw;
}

/** The route of a path, its parameters, and the locale of its locale segment. */
export interface RouteMatch {
  route: ClientRoute;
  params: Record<string, string>;
  locale?: string;
}

const PARAM = /^:([A-Za-z0-9_]+)(?:\{(.+)\})?(\?)?$/;

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The parameters of `pathname` under the route pattern `pattern`, or undefined. The pattern takes
 * the syntax of `http` routes: `:name`, `:name?`, `:name{regex}` and a last `*`.
 */
export function matchPath(pattern: string, pathname: string): Record<string, string> | undefined {
  const names: string[] = [];
  let source = '';
  for (const part of pattern.split('/').filter((p) => p !== '')) {
    if (part === '*') {
      names.push('*');
      source += '(?:/(.*))?';
      continue;
    }
    const param = PARAM.exec(part);
    if (param === null) {
      source += `/${escapeRe(part)}`;
      continue;
    }
    names.push(param[1] ?? '');
    const inner = param[2] ?? '[^/]+';
    source += param[3] === undefined ? `/(${inner})` : `(?:/(${inner}))?`;
  }
  const found = new RegExp(`^${source}/?$`).exec(pathname);
  if (found === null) return undefined;
  const params: Record<string, string> = {};
  names.forEach((name, i) => {
    const value = found[i + 1];
    if (value !== undefined) params[name] = decodeURIComponent(value);
  });
  return params;
}

/**
 * The page route of `pathname`. A route with `locales: 'prefix'` matches only under the segment of
 * a locale of `segments` (locale to segment), and the match names that locale.
 */
export function matchRoute(routes: readonly ClientRoute[], segments: Readonly<Record<string, string>>, pathname: string): RouteMatch | undefined {
  for (const route of routes) {
    if (route.locales === 'none') {
      const params = matchPath(route.path, pathname);
      if (params !== undefined) return { route, params };
      continue;
    }
    for (const [locale, segment] of Object.entries(segments)) {
      const params = matchPath(route.path === '/' ? `/${segment}` : `/${segment}${route.path}`, pathname);
      if (params !== undefined) return { route, params, locale };
    }
  }
  return undefined;
}

/** The path below the mount `base` (`/` or `/tg/`): the route table holds paths below it. */
export function pathBelow(base: string, pathname: string): string {
  const mount = base.replace(/\/+$/, '');
  if (mount === '') return pathname;
  if (pathname === mount) return '/';
  return pathname.startsWith(`${mount}/`) ? pathname.slice(mount.length) : pathname;
}

/** What the page outlet shows: one page with its props, or the fallback, the 404 or the error page. */
export interface PageView<C> {
  /** The path and the query of the view, as the router location gives them. */
  key: string;
  page: string;
  content: PageContent;
  /** The page module. Absent for a `not-found` or `error` view of no known page. */
  mod?: PageModule<C>;
  props: PageProps<any>;
  /** The head of a view that a navigation loaded. The server wrote the head of the first view. */
  head?: HeadTags;
  status?: number;
}

/** The view of the server document: its first render reads the payload and runs no `load`. */
export function payloadView<C>(payload: PagePayload, mod: PageModule<C> | undefined, t: Translate, search: string): PageView<C> {
  const props: PageProps<any> = { data: payload.data, locale: payload.locale, params: payload.params, query: payload.query, path: payload.path, t };
  return {
    key: `${payload.path}${search}`,
    page: payload.page,
    content: payload.content,
    ...(mod === undefined ? {} : { mod }),
    props,
    ...(payload.status === undefined ? {} : { status: payload.status }),
  };
}

/** What a navigation needs to load a page in the browser. */
export interface ViewSource<C> {
  routes: readonly ClientRoute[];
  segments: Readonly<Record<string, string>>;
  base: string;
  pages: PageMap<C>;
  /** The browser API client that `load` gets. */
  api: unknown;
  i18n: ClientI18n;
  /** The locale of the document. A link into another locale makes a document request. */
  locale: string;
  /** True in a Telegram Mini App document: `load` gets it as `mini`. */
  mini: boolean;
}

/** The result of the load step: a view, a redirect to follow, or a document request. */
export type LoadOutcome<C> = { kind: 'view'; view: PageView<C> } | { kind: 'redirect'; location: string } | { kind: 'document' };

/** The 4xx status of a refusal that `load` passed on, for example an API answer. */
function refusalStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

/** True when the client router can show `url` without a document request. */
export function routable<C>(source: ViewSource<C>, url: URL): boolean {
  const match = matchRoute(source.routes, source.segments, pathBelow(source.base, url.pathname));
  return match !== undefined && (match.locale === undefined || match.locale === source.locale);
}

/**
 * Loads the page of `url` in the browser: the page module, its namespaces, then `load` with the
 * browser API client. `redirect()` gives a redirect, `notFound()` the 404 view, and any other
 * failure of `load` the error view. A URL outside the route table or in another locale gives a
 * document request.
 */
export async function loadView<C>(source: ViewSource<C>, url: URL): Promise<LoadOutcome<C>> {
  const match = matchRoute(source.routes, source.segments, pathBelow(source.base, url.pathname));
  if (match === undefined || (match.locale !== undefined && match.locale !== source.locale)) return { kind: 'document' };
  const { locale, i18n } = source;
  const query = Object.fromEntries(url.searchParams);
  const params = match.params;
  const key = `${url.pathname}${url.search}`;
  const mod = await resolvePage(source.pages, match.route.page);
  await Promise.all((mod.namespaces ?? []).map((ns) => i18n.load(ns)));
  const base = { locale, params, query, path: url.pathname, t: i18n.t };
  try {
    const data = await runLoader(mod as PageModule<unknown>, { api: source.api, locale, params, query, url, mini: source.mini });
    const head = mod.head?.({ data, t: i18n.t, locale, params, query, url });
    return { kind: 'view', view: { key, page: match.route.page, content: 'page', mod, props: { ...base, data }, ...(head === undefined ? {} : { head }) } };
  } catch (err) {
    if (err instanceof PageSignal && err.location !== undefined) return { kind: 'redirect', location: err.location };
    const status = err instanceof PageSignal ? err.status : refusalStatus(err);
    if (status === 404) return { kind: 'view', view: { key, page: match.route.page, content: 'not-found', mod, props: { ...base, data: undefined }, status } };
    console.error(`[launchwright] The load of page "${match.route.page}" failed in the browser`, err);
    return { kind: 'view', view: { key, page: match.route.page, content: 'error', mod, props: { ...base, data: undefined }, status: status ?? 500 } };
  }
}

/** The key of a meta tag (`name`, else `property`) or of a link tag (`rel` and `hreflang`). */
function tagSelector(kind: 'meta' | 'link', attrs: Readonly<Record<string, string>>): string | undefined {
  const q = (v: string): string => JSON.stringify(v);
  if (kind === 'meta') {
    if (attrs.name !== undefined) return `meta[name=${q(attrs.name)}]`;
    return attrs.property === undefined ? undefined : `meta[property=${q(attrs.property)}]`;
  }
  // Only these links belong to a page. A stylesheet or a preload of the app stays.
  if (attrs.rel !== 'canonical' && attrs.rel !== 'alternate') return undefined;
  return attrs.hreflang === undefined ? `link[rel=${q(attrs.rel)}]:not([hreflang])` : `link[rel=${q(attrs.rel)}][hreflang=${q(attrs.hreflang)}]`;
}

/** The marker of a head tag that a navigation wrote. The next navigation removes it. */
export const HEAD_MARKER = 'data-lw-head';

/**
 * Writes the head of a page that a navigation showed: the title, the meta and link tags and the
 * JSON-LD scripts. A tag replaces the tag of the same key that the server or the last navigation
 * wrote. The tags of the last navigation that the new page does not set go.
 */
export function applyHead(doc: Document, tags: HeadTags): void {
  const head = mergeHead({}, tags);
  if (head.title !== undefined) doc.title = head.title;
  for (const old of Array.from(doc.head.querySelectorAll(`[${HEAD_MARKER}]`))) old.remove();
  const write = (kind: 'meta' | 'link', attrs: Readonly<Record<string, string>>): void => {
    const selector = tagSelector(kind, attrs);
    if (selector !== undefined) for (const old of Array.from(doc.head.querySelectorAll(selector))) old.remove();
    const el = doc.createElement(kind);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    el.setAttribute(HEAD_MARKER, '');
    doc.head.append(el);
  };
  for (const attrs of head.meta ?? []) write('meta', attrs);
  for (const attrs of head.links ?? []) write('link', attrs);
  if (head.jsonLd !== undefined) {
    for (const old of Array.from(doc.head.querySelectorAll('script[type="application/ld+json"]'))) old.remove();
    for (const data of head.jsonLd) {
      const script = doc.createElement('script');
      script.type = 'application/ld+json';
      script.textContent = JSON.stringify(data);
      script.setAttribute(HEAD_MARKER, '');
      doc.head.append(script);
    }
  }
}

/**
 * Sends each click on a same-origin link to `handle`, which returns true when the client router
 * takes the link. The default action of a taken link stops. A link with `data-lw-reload`,
 * `download`, `rel="external"` or a target, a click with a modifier key, a link to another
 * origin and a link to a hash of this page keep the default action: a document request.
 */
export function interceptLinks(doc: Document, handle: (url: URL) => boolean): () => void {
  const win = doc.defaultView;
  const onClick = (event: MouseEvent): void => {
    if (win === null || event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    const anchor = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof win.HTMLAnchorElement);
    if (anchor === undefined || !anchor.hasAttribute('href')) return;
    if (anchor.hasAttribute('data-lw-reload') || anchor.hasAttribute('download') || (anchor.target !== '' && anchor.target !== '_self')) return;
    if ((anchor.getAttribute('rel') ?? '').split(/\s+/).includes('external')) return;
    const url = new URL(anchor.href, doc.baseURI);
    if (url.origin !== win.location.origin || (url.protocol !== 'http:' && url.protocol !== 'https:')) return;
    const here = win.location;
    if (url.hash !== '' && url.pathname === here.pathname && url.search === here.search) return;
    if (handle(url)) event.preventDefault();
  };
  doc.addEventListener('click', onClick);
  return () => doc.removeEventListener('click', onClick);
}

/** The scroll positions of the views of one page load. */
export interface ScrollMemory {
  /** Saves the position of the view on screen, before a navigation to another view. */
  leave(): void;
  /**
   * Scrolls for the view `key` that the router just showed: to its saved position after back or
   * forward, else to the element of `hash`, else to the top.
   */
  arrive(key: string, hash?: string): void;
  dispose(): void;
}

/**
 * The scroll memory of the window. It turns off the scroll restoration of the browser, because
 * the router shows the next view only after its `load`. A `popstate` marks the next arrival as
 * back or forward. Positions stay in the memory of this page load only.
 */
export function createScrollMemory(win: Window, first: string): ScrollMemory {
  const positions = new Map<string, number>();
  let current = first;
  let pop = false;
  const history = win.history;
  const before = history.scrollRestoration;
  history.scrollRestoration = 'manual';
  const onPop = (): void => {
    positions.set(current, win.scrollY);
    pop = true;
  };
  win.addEventListener('popstate', onPop);
  return {
    leave() {
      positions.set(current, win.scrollY);
    },
    arrive(key, hash) {
      const back = pop;
      pop = false;
      current = key;
      const saved = positions.get(key);
      if (back && saved !== undefined) {
        win.scrollTo(0, saved);
        return;
      }
      const target = hash === undefined || hash === '' ? null : win.document.getElementById(decodeURIComponent(hash.slice(1)));
      if (target === null) win.scrollTo(0, 0);
      else target.scrollIntoView();
    },
    dispose() {
      win.removeEventListener('popstate', onPop);
      history.scrollRestoration = before;
    },
  };
}
