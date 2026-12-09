// Pages with loaders: the types that a page file uses and the steps that the server
// renderer and the client entry share. No UI library is imported here.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { GeneratedClientOptions } from './api.mts';
import type { Translate } from './i18n.mts';

/** What a loader gets, on the server and on the client. */
export interface LoadArgs<Api = any> {
  /** The typed API client. On the server, the renderer option `api` makes it per request. */
  api: Api;
  locale: string;
  params: Record<string, string>;
  query: Record<string, string>;
  url: URL;
  /** The request on the server. Undefined on the client. */
  request?: Request;
  /**
   * True in a Telegram Mini App document. The server never knows the reader there: a load of the
   * reader's data returns none, and the page loads it after the `initData` exchange.
   */
  mini: boolean;
}

/** A page loader. Its result is the `data` of the page. */
export type Loader<T = unknown, Api = any> = (args: LoadArgs<Api>) => T | Promise<T>;

/** Declares the loader of a page. It only gives the loader its type. */
export function loader<T, Api = any>(fn: (args: LoadArgs<Api>) => T | Promise<T>): Loader<T, Api> {
  return fn;
}

/** The data type of a loader: `LoaderData<typeof load>`. */
export type LoaderData<L> = L extends (...args: any[]) => infer R ? Awaited<R> : undefined;

/** The props of a page component: `PageProps<typeof load>`. */
export interface PageProps<L = undefined> {
  data: LoaderData<L>;
  locale: string;
  params: Record<string, string>;
  query: Record<string, string>;
  /** The path of the page, without the query. */
  path: string;
  t: Translate;
}

/** The head of a page. The renderer writes each tag with escaped values. */
export interface HeadTags {
  title?: string;
  description?: string;
  /** The og and Twitter image URL. */
  image?: string;
  imageAlt?: string;
  canonical?: string;
  noindex?: boolean;
  /** More `<meta>` tags, as attribute maps. */
  meta?: ReadonlyArray<Readonly<Record<string, string>>>;
  /** More `<link>` tags, as attribute maps. */
  links?: ReadonlyArray<Readonly<Record<string, string>>>;
  /** Structured data: each value becomes one `<script type="application/ld+json">`. */
  jsonLd?: readonly unknown[];
}

export interface HeadArgs<T> {
  data: T;
  t: Translate;
  locale: string;
  params: Record<string, string>;
  query: Record<string, string>;
  url: URL;
}

export type HeadFn<T = any> = (args: HeadArgs<T>) => HeadTags;

/** Declares the head of a page from its loader data: `head<typeof load>(({ data, t }) => ({ title }))`. */
export function head<L = undefined>(fn: HeadFn<LoaderData<L>>): HeadFn<LoaderData<L>> {
  return fn;
}

/** A page file: the component as the default export, and optional `load`, `head`, `namespaces`, `ssr`, `fallback` and `examples`. */
export interface PageModule<C = unknown> {
  default: C;
  load?: Loader<any, any>;
  head?: HeadFn<any>;
  /** The i18n namespaces that the page needs before it renders. */
  namespaces?: readonly string[];
  /** False renders the page in the browser only. It wins over the route group and the app. */
  ssr?: boolean;
  /** What the server renders in the page slot of a page with `ssr` false. */
  fallback?: C;
  /** URLs of a route with parameters, for the parity check. */
  examples?: readonly string[];
}

/** The plain API of a server render when the root module has no `createApi`. */
export interface RawApi {
  fetch(path: string, init?: RequestInit): Promise<Response>;
}

/** `src/root.tsx` of an app: the parts around every page. */
export interface RootModule<C = unknown> {
  /** Wraps the page outlet: a component of the UI library that gets `{ children }`, not page props. */
  default?: unknown;
  /** The page of a `notFound()`. */
  notFound?: C;
  /** The page of a failed `load`. */
  error?: C;
  /** The typed API client of `load`, over the fetch that the server or the browser gives. */
  createApi?: (opts: GeneratedClientOptions) => unknown;
}

/** A page file, or a function that imports it. */
export type PageSource<C = unknown> = PageModule<C> | (() => Promise<PageModule<C>>);

/** The pages of an app by page name, the name that `g.page(path, name)` of `http` gives. */
export type PageMap<C = unknown> = Readonly<Record<string, PageSource<C>>>;

/** The page file of a page name. Throws `client.page.unknown` for a name the map does not have. */
export async function resolvePage<C>(pages: PageMap<C>, name: string): Promise<PageModule<C>> {
  const source = Object.hasOwn(pages, name) ? pages[name] : undefined;
  if (source === undefined) {
    throw new LaunchwrightError('client.page.unknown', `No page "${name}" in the page map. Known pages: ${Object.keys(pages).join(', ') || 'none'}`, {
      context: { page: name },
    });
  }
  const mod = typeof source === 'function' ? await source() : source;
  if (mod.default === undefined) {
    throw new LaunchwrightError('client.page.invalid', `Page "${name}" has no default export (the component)`, { context: { page: name } });
  }
  return mod;
}

/** A redirect or a not-found that a loader throws. The renderer turns it into a response. */
export class PageSignal extends Error {
  readonly status: number;
  readonly location: string | undefined;

  constructor(status: number, location?: string) {
    super(location === undefined ? `Page signal ${status}` : `Redirect ${status} to ${location}`);
    this.name = 'PageSignal';
    this.status = status;
    this.location = location;
  }
}

/** Ends a loader with a redirect. */
export function redirect(location: string, status: 301 | 302 | 303 | 307 | 308 = 302): never {
  throw new PageSignal(status, location);
}

/** Ends a loader with a 404. */
export function notFound(): never {
  throw new PageSignal(404);
}

/** Runs the loader of a page. A page without `load` has `data` undefined. */
export async function runLoader(mod: PageModule<unknown>, args: LoadArgs): Promise<unknown> {
  return mod.load === undefined ? undefined : await mod.load(args);
}
