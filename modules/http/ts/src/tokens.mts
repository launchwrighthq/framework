import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { token } from '@launchwrighthq/kernel';
import type { VitalsSink } from '@launchwrighthq/observe';
import type { ErrorBodyShaper, RequestContext } from './services/context.mts';
import type { LocaleResolver } from './services/locale.mts';
import type { HttpMetrics } from './services/metrics.mts';
import type { Middleware } from './services/middleware.mts';
import type { RatePolicies, RateStore } from './services/rate.mts';
import type { ModuleRouteTable, RouteEntry } from './services/routes.mts';
import type { HttpClient } from './services/client.mts';
import type { Sizing } from './services/sizing.mts';
import type { ForwardAuthManager } from './services/forward-auth.mts';
import type { DocumentHeaders } from './services/static-files.mts';

/** The context of the current request. `buildHonoApp` binds it in each request scope. */
export const REQUEST = token<RequestContext>('http.request');

/** The locale resolver. The `http` provider binds `defaultLocaleResolver`; the `i18n` module replaces it. */
export const LOCALE_RESOLVER = token<LocaleResolver>('http.localeResolver');

/** The shared HTTP client with retry. The `http` provider binds it from config `http.client`. */
export const HTTP_CLIENT = token<HttpClient>('http.client');

/**
 * The forward auth drivers of the forward routes. The `http` provider binds it from config
 * `http.forward`; a project adds a driver with `extend()` and names it in `http.forward.auth`.
 */
export const HTTP_FORWARD_AUTH = token<ForwardAuthManager>('http.forwardAuth');

/** The container size from the cgroup limits. The `http` provider binds `readSizing()`; `buildHonoApp` reads the admission defaults from it. */
export const HTTP_SIZING = token<Sizing>('http.sizing');

/**
 * The counters of `rateLimit` and of the inline rates of `api` endpoints. The `http` provider binds
 * a `MemoryRateStore`, and the `ratelimit` module replaces it with its default store. A deployed
 * app refuses a store with `local` when the rate register is not empty.
 */
export const RATE_STORE = token<RateStore>('http.rateStore');

/**
 * Named rate limit policies. The `ratelimit` module binds it. A route `rateLimit` that is not an
 * inline rate (such as `60/min`) names a policy here.
 */
export const RATE_POLICIES = token<RatePolicies>('http.ratePolicies');

/**
 * Gives the middleware that enforces `auth` and `permission` of a route, or undefined when the
 * guard does not handle the route. The `auth` and `rbac` modules bind guards. A route that sets
 * `auth` or `permission` and that no guard handles fails `buildHonoApp`.
 */
/** What a guard enforces for a route. `buildHonoApp` checks `auth` and `permission` separately. */
export interface GuardResult {
  middleware: Middleware;
  enforces: ReadonlyArray<'auth' | 'permission'>;
}
/** A guard looks at a route and returns the middleware it adds, or undefined when it does not apply. */
export type HttpGuard = (route: RouteEntry) => GuardResult | undefined;
export const HTTP_GUARDS = token<HttpGuard[]>('http.guards');

/** Renders a page route. Without a renderer, `buildHonoApp` does not mount page routes. */
export interface PageRenderer {
  render(page: string, ctx: RequestContext): Promise<Response>;
}
export const PAGE_RENDERER = token<PageRenderer>('http.pageRenderer');

/** The head tags of one page. A `meta` or `links` entry is the attribute map of one tag. */
export interface PageHead {
  title?: string;
  description?: string;
  canonical?: string;
  meta?: ReadonlyArray<Readonly<Record<string, string>>>;
  links?: ReadonlyArray<Readonly<Record<string, string>>>;
  jsonLd?: readonly unknown[];
}

/** Gives the head of a page from its name, the request and the data of its `load`. */
export type PageHeadSource = (input: { page: string; ctx: RequestContext; data: unknown }) => Promise<PageHead>;

/**
 * The head tags that a module adds to each rendered page. The `seo` module binds it when the
 * project binds none. The page renderer merges it under the page's own `head()`.
 */
export const PAGE_HEAD = token<PageHeadSource>('http.pageHead');

/** A connect-style Node middleware. It answers on `res`, or calls `next()` to pass the request on. */
export type NodeMiddleware = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void;

/** Node middleware that `serveNode` runs before Hono, in order, such as the Vite dev server. */
export const NODE_MIDDLEWARE = token<NodeMiddleware[]>('http.nodeMiddleware');

/**
 * Functions that `serveNode` calls with its HTTP server once it creates it, before the first
 * request: for example the Vite dev server, which puts its hot update socket on that server.
 */
export const NODE_SERVER_HOOKS = token<Array<(server: Server) => void>>('http.nodeServerHooks');

/**
 * Route tables that modules add to every app. `buildHonoApp` mounts them after the project tables.
 * The `http` provider binds an empty list, and a module adds its table in `boot()`, as the `storage`
 * submodule `http` does with `/_lw/storage`.
 */
export const HTTP_MODULE_ROUTES = token<ModuleRouteTable[]>('http.moduleRoutes');

/** More middleware for every request, after `clientIp` and `cors`. It also runs for a request that matches no route. */
export const HTTP_MIDDLEWARE = token<Middleware[]>('http.middleware');

/**
 * Shapes the body of every error answer of `buildHonoApp`: a thrown `HttpError`, a 500, and each
 * `errorBody` of a middleware or a guard. It returns the JSON body, or undefined for the default
 * `{ error: { code, message, ...fields } }`. The status and the headers stay. The `api` module
 * binds it for the error body and the error codes of a route group. Without it, every body is the default.
 */
export const HTTP_ERROR_BODY = token<ErrorBodyShaper>('http.errorBody');

/**
 * Counts answered requests. The `http` provider binds it to the `observe` counter `http.requests`
 * when the `observe` module is installed. Without a binding, `buildHonoApp` counts nothing.
 */
export const HTTP_METRICS = token<HttpMetrics>('http.metrics');

/**
 * Takes the status class and the latency of each answered request. The `http` provider binds it to
 * the `observe` vitals line when that line is on. Without a binding, `buildHonoApp` notes nothing.
 */
export const HTTP_VITALS = token<Pick<VitalsSink, 'noteRequest'>>('http.vitals');

/**
 * The headers of the document of a mounted web build, such as its `Content-Security-Policy`. A node
 * app binds it, and the mount of the build of a client-rendered web app gives it to `staticFiles`
 * as `fallback.headers`. Without a binding, the document gets `Cache-Control: no-store` and the
 * security headers of config `http.securityHeaders`.
 */
export const WEB_DOCUMENT_HEADERS = token<DocumentHeaders>('http.webDocumentHeaders');
