import { type App, CLOCK, LaunchwrightError, type Stamp } from '@launchwrighthq/kernel';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { TrieRouter } from 'hono/router/trie-router';
import { type HttpConfig, httpConfig } from '../config.mts';
import { healthRoutes, VERSION_PATH, versionRoutes } from '../routes.mts';
import {
  type GuardResult,
  HTTP_ERROR_BODY,
  HTTP_FORWARD_AUTH,
  HTTP_GUARDS,
  HTTP_METRICS,
  HTTP_VITALS,
  HTTP_MIDDLEWARE,
  HTTP_MODULE_ROUTES,
  HTTP_SIZING,
  type HttpGuard,
  LOCALE_RESOLVER,
  PAGE_RENDERER,
  type PageRenderer,
  RATE_POLICIES,
} from '../tokens.mts';
import { Admission, defaultAdmissionClasses } from './admission.mts';
import { clientIp } from './client-ip.mts';
import { callHandler, errorBody, errorResponse, HttpError, mergeInput, readBody, type RequestContext, toResponse, withHeaders } from './context.mts';
import { cors, corsByPath, type CorsPathRule, corsRuleFor } from './cors.mts';
import { csrf, csrfOrigin, type CsrfOriginOptions } from './csrf.mts';
import { type Dispatch, type DispatchParts, type Final, makeDispatch } from './dispatch.mts';
import { forwardFinal } from './forward.mts';
import { type ForwardAuthManager, forwardAuthManager } from './forward-auth.mts';
import { originAuth } from './origin.mts';
import { strictPath } from './strict-path.mts';
import { bodyLimit, timeout } from './limits.mts';
import { defaultLocaleResolver, type LocaleResolver } from './locale.mts';
import type { Middleware } from './middleware.mts';
import { isRateSpec, type RatePolicies, type RatePolicyRoute, rateLimit } from './rate.mts';
import { checkRateRegister, rateRegister } from './rate-register.mts';
import type { RouteEntry, RouteTable } from './routes.mts';
import { recordPageRoutes } from './page-routes.mts';
import { bindServedApp } from './serve-role.mts';
import { readSizing } from './sizing.mts';
import { securityHeaders } from './security-headers.mts';
import { keepRequestContext, tenantFrame } from './tenant-frame.mts';
import { requestTrace } from './trace.mts';
import { withRelease } from './release.mts';

/** The `http` config section, or the defaults when the app has no `http` provider. */
function readConfig(app: App): HttpConfig {
  try {
    return httpConfig.parse(app.config.section('http'));
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return httpConfig.parse({});
    throw err;
  }
}

/** The CORS rules of config: `http.corsRules`, then `http.cors` for every other path. */
function configCorsRules(cfg: HttpConfig): CorsPathRule[] {
  return [...cfg.corsRules, ...(cfg.cors !== undefined ? [{ ...cfg.cors, paths: ['/'] }] : [])];
}

/** The origins of the CORS rule of a route that may also write under `csrf: 'origin'`. `*` gives none. */
function corsOrigins(route: RouteEntry, cfg: HttpConfig): readonly string[] {
  const rule = route.cors ?? corsRuleFor(configCorsRules(cfg), route.path);
  return rule === undefined || rule === false || rule.origins === '*' ? [] : rule.origins;
}

/** True for a handler that reads the body itself and declares a file body, as an `api` endpoint with `upload`. */
function takesUpload(route: RouteEntry): boolean {
  const handler = route.handler as { body?: unknown; upload?: unknown } | undefined;
  return handler?.body === 'raw' && handler.upload !== undefined;
}

/** The options of the origin check of a route: the route group, then config `http.csrfOrigin`, then the CORS origins. */
function originCheck(route: RouteEntry, cfg: HttpConfig): CsrfOriginOptions {
  const own = route.csrfOrigin ?? {};
  return {
    origins: own.origins ?? cfg.csrfOrigin.origins ?? corsOrigins(route, cfg),
    sameHost: own.sameHost ?? cfg.csrfOrigin.sameHost,
    httpsHosts: own.httpsHosts ?? cfg.csrfOrigin.httpsHosts,
  };
}

/** Sets `Cache-Control` on a GET or HEAD response that has none. */
function cacheHeader(value: string): Middleware {
  return async (ctx, next) => {
    const res = await next();
    if ((ctx.req.method !== 'GET' && ctx.req.method !== 'HEAD') || res.headers.has('cache-control')) return res;
    return withHeaders(res, { 'cache-control': value });
  };
}

/** Refuses a request that reached the handler of an `auth` route with no actor. */
const requireActor: Middleware = async (ctx, next) => {
  if (ctx.actor === undefined) throw new HttpError(401, 'auth.required', 'Authentication is required.');
  return next();
};

/**
 * The rate limit of a route. An inline rate (`60/min`) counts in the store of the `ratelimit`
 * module when `RATE_POLICIES` is bound, else in the fixed window of `rateLimit` in this
 * process. Any other text names a policy of `RATE_POLICIES`. Throws `http.rate.policy` when no
 * `ratelimit` module is bound or the policy is unknown.
 */
function routeRateLimit(route: RouteEntry, policies: RatePolicies | undefined): RatePolicyRoute | undefined {
  const spec = route.rateLimit;
  if (spec === undefined) return undefined;
  if (isRateSpec(spec)) {
    if (policies?.inline !== undefined) return policies.inline(spec, route.id ?? `${route.method} ${route.path}`);
    return { middleware: rateLimit(spec), afterGuards: false };
  }
  if (policies === undefined || !policies.has(spec)) {
    throw new LaunchwrightError(
      'http.rate.policy',
      `Route ${route.method} ${route.path} names rate limit policy "${spec}", but ${policies === undefined ? 'the ratelimit module is not installed' : 'ratelimit.policies has no such policy'}. Use a rate such as 60/min, or add the policy.`,
      { context: { method: route.method, path: route.path, policy: spec } },
    );
  }
  return policies.route(spec);
}

/**
 * The middleware of one route: admission, timeout, rate limit, body limit, CSRF, guards, group and
 * route middleware, cache header. A named policy that keys by the actor runs right after the guards.
 */
function routeChain(route: RouteEntry, cfg: HttpConfig, guards: readonly HttpGuard[], policies: RatePolicies | undefined, admission: Admission): Middleware[] {
  const list: Middleware[] = [];
  // The CORS rules of the group come first, so every answer of the route carries them.
  if (route.cors !== undefined && route.cors !== false) list.push(cors(route.cors));
  list.push(admission.middleware(route.admission ?? 'default', `Route ${route.method} ${route.path}`), timeout(route.timeout ?? cfg.timeoutMs));
  const limit = routeRateLimit(route, policies);
  if (limit !== undefined && !limit.afterGuards) list.push(limit.middleware);
  const limitAfter = route.bodyLimitAfterMiddleware === true;
  const limitBody = bodyLimit(route.bodyLimit ?? cfg.bodyLimit, cfg.bodyLimitRefusal);
  if (!limitAfter) list.push(limitBody);
  const csrfMode = route.csrf ?? cfg.csrf;
  if (csrfMode === 'origin') list.push(csrfOrigin({ ...originCheck(route, cfg), upload: takesUpload(route) }));
  else if (csrfMode) list.push(csrf());
  if (route.auth !== undefined || route.permission !== undefined) {
    const found = guards.map((g) => g(route)).filter((r): r is GuardResult => r !== undefined);
    // Each gate needs its own guard, so an auth guard never stands in for a permission check.
    const missing: Array<'auth' | 'permission'> = [];
    if (route.auth !== undefined && !found.some((f) => f.enforces.includes('auth'))) missing.push('auth');
    if (route.permission !== undefined && !found.some((f) => f.enforces.includes('permission'))) missing.push('permission');
    if (missing.length > 0) {
      throw new LaunchwrightError(
        'http.guard.missing',
        `Route ${route.method} ${route.path} sets ${missing.join(' and ')}, but no guard in HTTP_GUARDS enforces it. Add the auth or rbac module.`,
        { context: { method: route.method, path: route.path, auth: route.auth, permission: route.permission, missing } },
      );
    }
    list.push(...found.map((f) => f.middleware));
    // A guard may pass a request on for another guard (mixed auth such as session or api-key).
    // After all guards, a route that sets auth must have an actor, so no gate fails open.
    if (route.auth !== undefined) list.push(requireActor);
  }
  if (limit !== undefined && limit.afterGuards) list.push(limit.middleware);
  list.push(...route.middleware);
  if (limitAfter) list.push(limitBody);
  if (route.cache !== undefined) list.push(cacheHeader(route.cache));
  return list;
}

/**
 * The built-in routes: the health route unless `http.health.enabled` is false, the version route
 * unless `http.version.enabled` is false, and the route tables that modules add in `HTTP_MODULE_ROUTES`.
 */
function builtinRoutes(app: App, cfg: HttpConfig): readonly RouteEntry[] {
  const added = app.has(HTTP_MODULE_ROUTES) ? app.get(HTTP_MODULE_ROUTES).flatMap((t) => t.routes) : [];
  return [...(cfg.health.enabled ? healthRoutes(cfg.health).routes : []), ...(cfg.version.enabled ? versionRoutes().routes : []), ...added];
}

/** The paths that origin auth never guards: the health and version routes, which a load balancer and `lw deploy status` call. */
function probePaths(cfg: HttpConfig): string[] {
  return [...(cfg.health.enabled ? [cfg.health.path] : []), ...(cfg.version.enabled ? [VERSION_PATH] : [])];
}

/** The path with the right case of a locale segment and without a trailing slash. */
function canonicalPath(path: string, segments: readonly string[]): string {
  let out = path.length > 1 ? path.replace(/\/+$/, '') : path;
  if (out === '') out = '/';
  const first = out.split('/')[1] ?? '';
  const right = segments.find((s) => s.toLowerCase() === first.toLowerCase());
  if (right !== undefined && right !== first) out = `/${right}${out.slice(first.length + 1)}`;
  return out;
}

/** The parts of `buildHonoApp` that every route shares. */
interface Parts extends DispatchParts {
  cfg: HttpConfig;
  guards: readonly HttpGuard[];
  policies: RatePolicies | undefined;
  renderer: PageRenderer | undefined;
  admission: Admission;
  forwardAuth: ForwardAuthManager;
  locales: Array<{ locale: string; segment: string }>;
}

/** The middleware of every request: strict path, origin auth, client IP, CORS of config, then `HTTP_MIDDLEWARE`. */
function globalChain(app: App, cfg: HttpConfig): Middleware[] {
  const rules = configCorsRules(cfg);
  const globalCors = rules.length === 0 ? undefined : corsByPath(rules);
  return [
    ...(cfg.strictPath ? [strictPath()] : []),
    ...(cfg.origin !== undefined ? [originAuth({ ...cfg.origin, exempt: [...cfg.origin.exempt, ...probePaths(cfg)] })] : []),
    clientIp({ trustedProxies: cfg.trustedProxies, forwardedHost: cfg.forwardedHost, ...(cfg.clientIpHeader !== undefined ? { header: cfg.clientIpHeader } : {}) }),
    // A route of a group with its own `cors` skips the CORS rules of config.
    ...(globalCors !== undefined ? [(ctx: RequestContext, next: () => Promise<Response>) => (ctx.route?.cors !== undefined ? next() : globalCors(ctx, next))] : []),
    ...(app.has(HTTP_MIDDLEWARE) ? app.get(HTTP_MIDDLEWARE) : []),
  ];
}

/** Reads the config and the bound tokens of `app` once for the whole Hono app. */
function readParts(app: App): Parts {
  const cfg = readConfig(app);
  const resolver: LocaleResolver = app.has(LOCALE_RESOLVER) ? app.get(LOCALE_RESOLVER) : defaultLocaleResolver;
  const sizing = app.has(HTTP_SIZING) ? app.get(HTTP_SIZING) : readSizing();
  return {
    app,
    cfg,
    log: app.log.child({ module: 'http' }),
    clock: app.get(CLOCK),
    resolver,
    guards: app.has(HTTP_GUARDS) ? app.get(HTTP_GUARDS) : [],
    policies: app.has(RATE_POLICIES) ? app.get(RATE_POLICIES) : undefined,
    renderer: app.has(PAGE_RENDERER) ? app.get(PAGE_RENDERER) : undefined,
    metrics: app.has(HTTP_METRICS) ? app.get(HTTP_METRICS) : undefined,
    vitals: app.has(HTTP_VITALS) ? app.get(HTTP_VITALS) : undefined,
    forwardAuth: app.has(HTTP_FORWARD_AUTH) ? app.get(HTTP_FORWARD_AUTH) : forwardAuthManager(cfg.forward, app),
    admission: new Admission({ ...defaultAdmissionClasses(sizing), ...cfg.admission.classes }, cfg.admission.retryAfterSeconds),
    shaper: app.has(HTTP_ERROR_BODY) ? app.get(HTTP_ERROR_BODY) : undefined,
    release: app.config.section<Stamp>('stamp').release,
    security: securityHeaders(cfg.securityHeaders, app.deployed),
    trace: requestTrace(cfg.trace, cfg.trustedProxies),
    frame: tenantFrame(app),
    globalChain: globalChain(app, cfg),
    locales: resolver.supported.map((locale) => ({ locale, segment: resolver.segment(locale) })),
  };
}

/** The Hono app and its route list. A second route with the same method and path throws `http.route.duplicate`. */
class Mounter {
  readonly hono = new Hono({ strict: true });
  /** The GET paths, for the canonical-path redirect of `notFound`. */
  readonly matcher = new TrieRouter<true>();
  private readonly seen = new Set<string>();

  constructor(readonly dispatch: Dispatch) {}

  has(method: string, path: string): boolean {
    return this.seen.has(`${method} ${path}`);
  }

  mount(method: string, path: string, run: (c: Context) => Promise<Response>, route?: RouteEntry): void {
    const key = `${method} ${path}`;
    if (this.seen.has(key)) {
      throw new LaunchwrightError('http.route.duplicate', `Two routes have the method and path ${key}`, {
        context: { method, path, id: route?.id, module: route?.module },
      });
    }
    this.seen.add(key);
    if (method === 'GET') this.matcher.add('GET', path, true);
    this.hono.on(method, path, run);
  }

  /**
   * The CORS preflight of a path whose group sets `cors`: the group rules answer it, and config
   * `http.cors` does not. The first route of a path decides. An OPTIONS that is not a preflight gets 404.
   */
  preflight(path: string, route: RouteEntry, locale: string | undefined): void {
    if (route.cors === undefined || this.seen.has(`OPTIONS ${path}`)) return;
    this.seen.add(`OPTIONS ${path}`);
    const chain = route.cors === false ? [] : [cors(route.cors)];
    this.hono.on('OPTIONS', path, (c) => this.dispatch(c, route, locale, chain, async () => errorBody(404, 'http.not_found', 'Not found')));
  }
}

/** A response that the project built. Its body can be a stream, so in an app with a database it keeps the tenant of the request. */
function keepStream(res: Response, parts: Parts): Response {
  return parts.frame === undefined ? res : keepRequestContext(res);
}

/** The last step of a page route: the page renderer. */
function pageFinal(renderer: PageRenderer, route: RouteEntry, parts: Parts): Final {
  const page = route.page ?? '';
  return async (ctx) => keepStream(await renderer.render(page, ctx), parts);
}

/** The last step of a forward or handler route. */
function routeFinal(route: RouteEntry, parts: Parts): Final {
  if (route.kind === 'forward') return forwardFinal(route, parts.cfg.forward, { clock: parts.clock, log: parts.log, auth: parts.forwardAuth });
  const handler = route.handler;
  if (handler === undefined) throw new LaunchwrightError('http.route.invalid', `Route ${route.method} ${route.path} has no handler`);
  if (route.body === 'raw' || (handler as { body?: unknown }).body === 'raw') return async (ctx) => toResponse(await callHandler(handler, { ctx, input: mergeInput(ctx, undefined), body: undefined }));
  return async (ctx) => {
    const body = await readBody(ctx);
    const value = await callHandler(handler, { ctx, input: mergeInput(ctx, body), body });
    return value instanceof Response ? keepStream(value, parts) : toResponse(value);
  };
}

/** Mounts each route, once per locale for a `prefix` route. Returns true when a route has the locale prefix. */
function mountRoutes(m: Mounter, parts: Parts, routes: readonly RouteEntry[]): boolean {
  let skippedPages = 0;
  let prefixed = false;
  const renderer = parts.renderer;
  for (const route of routes) {
    let final: Final;
    if (route.kind === 'page') {
      if (renderer === undefined) {
        skippedPages += 1;
        continue;
      }
      final = pageFinal(renderer, route, parts);
    } else final = routeFinal(route, parts);
    const chain = routeChain(route, parts.cfg, parts.guards, parts.policies, parts.admission);
    if (route.locales === 'prefix') {
      prefixed = true;
      for (const { locale, segment } of parts.locales) {
        const path = route.path === '/' ? `/${segment}` : `/${segment}${route.path}`;
        m.mount(route.method, path, (c) => m.dispatch(c, route, locale, chain, final), route);
        m.preflight(path, route, locale);
      }
    } else {
      m.mount(route.method, route.path, (c) => m.dispatch(c, route, undefined, chain, final), route);
      m.preflight(route.path, route, undefined);
    }
  }
  if (skippedPages > 0) parts.log.info('http.pages.skipped', { count: skippedPages, reason: 'no PAGE_RENDERER is bound' });
  return prefixed;
}

/** The bare root redirect of a site with locale prefixes, the 404 with the canonical-path redirect, and the error answer. */
function mountFallbacks(m: Mounter, parts: Parts, prefixed: boolean): void {
  if (prefixed && !m.has('GET', '/')) {
    // The bare root goes to the locale of the request: stored choice, Accept-Language, default.
    m.mount('GET', '/', (c) =>
      m.dispatch(c, undefined, undefined, [], async (ctx) => {
        const target = `/${parts.resolver.segment(ctx.locale)}${ctx.url.search}`;
        return new Response(null, { status: 302, headers: { location: target, vary: 'Accept-Language, Cookie' } });
      }, '/'),
    );
  }
  const segments = parts.locales.map((l) => l.segment);
  m.hono.notFound((c) =>
    m.dispatch(c, undefined, undefined, [], async (ctx) => {
      if (ctx.req.method === 'GET' || ctx.req.method === 'HEAD') {
        const canonical = canonicalPath(ctx.url.pathname, segments);
        if (canonical !== ctx.url.pathname && (m.matcher.match('GET', canonical)[0]?.length ?? 0) > 0) {
          return new Response(null, { status: 301, headers: { location: `${canonical}${ctx.url.search}` } });
        }
      }
      return errorBody(404, 'http.not_found', 'Not found');
    }),
  );
  m.hono.onError((err) => withRelease(errorResponse(err, parts.log), parts.release));
}

/**
 * Builds the Hono app of the route tables. Each request gets its own container scope with
 * `REQUEST` bound; the scope is disposed after the response. Every answer, an error too, carries
 * `x-lw-release` with the release id of section `stamp`. Throws `http.route.duplicate` for two
 * routes with the same method and path, and `http.guard.missing` for a route with `auth` or
 * `permission` that no guard handles, and the errors of `forwardFinal` for a forward route. Page
 * routes are mounted only when `PAGE_RENDERER` is bound; `pageRoutesOf(app)` lists them either way.
 * The rate register of the routes passes `checkRateRegister` before any route mounts.
 */
export function buildHonoApp(app: App, tables: readonly RouteTable[]): Hono {
  const parts = readParts(app);
  const mounter = new Mounter(makeDispatch(parts));
  const routes = [...tables.flatMap((t) => t.routes), ...builtinRoutes(app, parts.cfg)];
  recordPageRoutes(app, routes);
  const inRateStore = parts.policies?.inline === undefined;
  checkRateRegister(app, rateRegister(app, routes, parts.globalChain, (spec) => inRateStore && isRateSpec(spec)));
  mountFallbacks(mounter, parts, mountRoutes(mounter, parts, routes));
  bindServedApp(mounter.hono, app);
  return mounter.hono;
}
