import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { Handler } from './context.mts';
import type { CorsOptions } from './cors.mts';
import type { CsrfOriginOptions } from './csrf.mts';
import type { Middleware } from './middleware.mts';

/**
 * The CSRF check of a route. `true`: the double-submit cookie check. `'origin'`: the `Origin` and
 * `Sec-Fetch-Site` check with JSON bodies only. `false`: no check.
 */
export type CsrfMode = boolean | 'origin';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * The og:image option of a route group: a template id and the props it takes from the
 * page data. `http` only carries it on each route of the group. The `seo` module reads it, and
 * gives the other keys (`alt`, `format`) their meaning.
 */
export interface GroupOg {
  template: string;
  props: (data: any) => unknown;
  [option: string]: unknown;
}

/** The options of a route group. A nested group inherits them; a route can override most. */
export interface GroupOptions {
  /** A name for the group. Nested names join with a dot, for example `account.library`. */
  name?: string;
  /** A path prefix such as `/auth`. Nested prefixes join. */
  prefix?: string;
  /** `prefix` adds `/<locale>` before every path of the group. The default is `none`. */
  locales?: 'prefix' | 'none';
  /** The auth methods, for example `session` or `['session', 'api-key']`. A guard enforces them. */
  auth?: string | string[];
  /** The permission that a guard checks. */
  permission?: string;
  /** The session audience of the group, for example `operator`. The `auth` module reads it. */
  audience?: string;
  /** Middleware for every route of the group. Outer groups run first. */
  middleware?: Middleware[];
  /** Server-side rendering of the pages of the group. The narrowest group wins over the app value. */
  ssr?: boolean;
  /** The client app that renders the pages of the group, for example `console`. */
  app?: string;
  /** A rate limit such as `60/min`, or the name of a `ratelimit` policy, for each route of the group. */
  rateLimit?: string;
  /** A `Cache-Control` value for GET and HEAD responses that have none. */
  cache?: string;
  /** `false` turns the CSRF check off, `'origin'` picks the origin check. The default comes from config `http.csrf`. */
  csrf?: CsrfMode;
  /**
   * The options of the origin check (`csrf: 'origin'`) of the routes of the group. Each key set
   * here replaces the key of config `http.csrfOrigin`. An inner group replaces it.
   */
  csrfOrigin?: CsrfOriginOptions;
  /**
   * The CORS rules of the routes of the group. They replace config `http.cors` for these routes,
   * also for a preflight. `false` sends no CORS headers for these routes. An inner group replaces it.
   */
  cors?: CorsOptions | false;
  /** The largest request body, in bytes or as `1mb`. The default comes from config `http.bodyLimit`. */
  bodyLimit?: number | string;
  /**
   * `true` runs the body limit after the middleware of the group and the route, not before the
   * CSRF check and the guards. A middleware can then answer an oversized request its own way
   * before the limit answers 413. Default: false.
   */
  bodyLimitAfterMiddleware?: boolean;
  /** The longest time for a response, in milliseconds. The default comes from config `http.timeoutMs`. */
  timeout?: number;
  /** The admission class, for example `critical` or `bulk`. The default is `default`. Config `http.admission.classes` sets the caps. */
  admission?: string;
  /** The og:image option of the pages of the group, for the `seo` module. An inner group replaces it. */
  og?: GroupOg;
  /** The `Content-Security-Policy` of the routes of the group, or `false` for none. The default comes from config `http.securityHeaders`. */
  csp?: string | false;
}

/**
 * The options of a forward route group. The group answers every method under
 * `prefix` with the response of the app process `target`, after the checks of the group options.
 */
export interface ForwardOptions extends Omit<GroupOptions, 'locales' | 'ssr' | 'app' | 'og'> {
  prefix: string;
  /** The app process, `<app>.<process>`. Config `http.forward.targets` gives its address. */
  target: string;
}

/** The options of one route. They override the group options. */
export interface RouteOptions {
  /** A stable id. A module route needs it, so the project can turn the route off or replace it. */
  id?: string;
  auth?: string | string[];
  permission?: string;
  /** Middleware for this route. It runs after the group middleware. */
  middleware?: Middleware[];
  rateLimit?: string;
  cache?: string;
  csrf?: boolean;
  bodyLimit?: number | string;
  /** See `GroupOptions.bodyLimitAfterMiddleware`. */
  bodyLimitAfterMiddleware?: boolean;
  timeout?: number;
  admission?: string;
  /** `raw`: the server parses no body, so `input` holds the query and the path values and the handler reads `ctx.req`. */
  body?: 'raw';
  /** The `Content-Security-Policy` of this route, or `false` for none. */
  csp?: string | false;
}

/** A page of a `pages()` list, for example a console page with its permission and sidebar data. */
export interface PageMeta {
  path: string;
  /** The page name, for example `notes/[id]`. */
  page: string;
  id?: string;
  permission?: string;
  [meta: string]: unknown;
}

/** The settings of a route after the group options and the route options merge. */
export interface RouteSettings {
  /** The names of the enclosing groups, outer first. */
  readonly groups: readonly string[];
  readonly locales: 'prefix' | 'none';
  readonly auth?: readonly string[];
  readonly permission?: string;
  /** The session audience of the innermost group that sets one. */
  readonly audience?: string;
  readonly middleware: readonly Middleware[];
  /** The `ssr` of the innermost group that sets one. Undefined: the app value applies. */
  readonly ssr?: boolean;
  readonly app?: string;
  readonly rateLimit?: string;
  readonly cache?: string;
  /** The API version of an `api()` group, for example `v1`. */
  readonly version?: string;
  /**
   * Set for an `api()` group with `path: false`: the path before the place where the version
   * segment would stand, for example `/api` for `/api/notes`. Empty at the root.
   */
  readonly versionBase?: string;
  readonly csrf?: CsrfMode;
  /** The origin check options of the innermost group that sets `csrfOrigin`. */
  readonly csrfOrigin?: CsrfOriginOptions;
  /** The CORS rules of the innermost group that sets `cors`. */
  readonly cors?: CorsOptions | false;
  readonly bodyLimit?: number | string;
  readonly bodyLimitAfterMiddleware?: boolean;
  readonly timeout?: number;
  readonly admission?: string;
  /** `raw`: the handler reads the request body itself. */
  readonly body?: 'raw';
  /** The `og` option of the innermost group that sets one. */
  readonly og?: GroupOg;
  /** The `Content-Security-Policy` of the route, or `false` for none. */
  readonly csp?: string | false;
}

/** One route of a route table. The table is data: the server, the renderer and the API catalogue read it. */
export interface RouteEntry extends RouteSettings {
  readonly kind: 'page' | 'handler' | 'forward';
  readonly method: Method;
  /** The full path without the locale segment, for example `/v1/users/:id`. */
  readonly path: string;
  readonly id?: string;
  /** The page name of a page route. */
  readonly page?: string;
  readonly handler?: Handler;
  /** The app process of a forward route, `<app>.<process>`. */
  readonly forward?: { readonly target: string };
  /** The other fields of a `PageMeta`. */
  readonly meta?: Readonly<Record<string, unknown>>;
  /** The module of a module route. */
  readonly module?: string;
  /** The prefix of the outermost group. `applyRouteConfig` replaces it. */
  readonly basePrefix: string;
}

export interface RouteTable {
  readonly routes: readonly RouteEntry[];
}

export interface ModuleRouteTable extends RouteTable {
  readonly module: string;
}

/** Adds a handler route. The type parameter lets a handler object literal carry any metadata. */
export type AddRoute = <H extends Handler>(path: string, h: H, o?: RouteOptions) => void;

export interface ApiBuilder {
  group(o: GroupOptions, fn: (g: ApiBuilder) => void): void;
  get: AddRoute;
  post: AddRoute;
  put: AddRoute;
  patch: AddRoute;
  delete: AddRoute;
}

/** The options of an API version group. */
export interface VersionOptions extends GroupOptions {
  version: string;
  /**
   * `false` leaves the version out of the path, for an API that had no version segment before. The
   * routes still carry `version`, so the catalogue, the client and the version states work the same.
   */
  path?: false;
}

export interface RouteBuilder extends Omit<ApiBuilder, 'group'> {
  group(o: GroupOptions, fn: (g: RouteBuilder) => void): void;
  page(path: string, page: string, o?: RouteOptions): void;
  pages(list: PageMeta[]): void;
  /** An API group under `/<version>`. Its routes carry `version`. */
  api(o: VersionOptions, fn: (a: ApiBuilder) => void): void;
  /** A forward route group to an app process. */
  forward(o: ForwardOptions): void;
}

interface Frame {
  settings: RouteSettings;
  prefix: string;
  basePrefix: string | undefined;
}

function routeError(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('http.route.invalid', message, { context });
}

const FORWARD_METHODS: readonly Method[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/** The auth methods whose actor the forward signs in full: a session, or an API key with its scope leaves. */
const FORWARD_AUTH: ReadonlySet<string> = new Set(['session', 'api-key']);

/** An app process name: `<app>.<process>`, for example `admin.serve`. */
export const FORWARD_TARGET = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

function checkPrefix(prefix: string): string {
  if (prefix === '') return '';
  if (!prefix.startsWith('/') || prefix.endsWith('/') || prefix.includes('//')) {
    throw routeError(`Prefix "${prefix}" must start with "/" and must not end with "/"`, { prefix });
  }
  return prefix;
}

/** Joins a prefix and a path. `/auth` and `/` give `/auth`. */
export function joinPath(prefix: string, path: string): string {
  if (!path.startsWith('/')) throw routeError(`Path "${path}" must start with "/"`, { path });
  if (path === '/') return prefix === '' ? '/' : prefix;
  return `${prefix}${path}`;
}

function toList(v: string | readonly string[] | undefined): readonly string[] | undefined {
  if (v === undefined) return undefined;
  return typeof v === 'string' ? [v] : [...v];
}

function defined<T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

function mergeGroup(parent: Frame, o: GroupOptions, api?: Pick<VersionOptions, 'version' | 'path'>): Frame {
  const prefix = checkPrefix(o.prefix ?? '');
  const version = api?.version;
  const inPath = version !== undefined && api?.path !== false;
  const versionPrefix = inPath ? `/${version}` : '';
  const own = `${prefix}${versionPrefix}`;
  const s = parent.settings;
  return {
    prefix: `${parent.prefix}${own}`,
    basePrefix: parent.basePrefix ?? own,
    settings: {
      ...s,
      ...defined({
        locales: o.locales,
        auth: toList(o.auth),
        permission: o.permission,
        audience: o.audience,
        ssr: o.ssr,
        app: o.app,
        rateLimit: o.rateLimit,
        cache: o.cache,
        csrf: o.csrf,
        csrfOrigin: o.csrfOrigin,
        cors: o.cors,
        bodyLimit: o.bodyLimit,
        bodyLimitAfterMiddleware: o.bodyLimitAfterMiddleware,
        timeout: o.timeout,
        admission: o.admission,
        og: o.og,
        csp: o.csp,
        version,
        versionBase: version !== undefined && !inPath ? `${parent.prefix}${prefix}` : undefined,
      }),
      groups: o.name === undefined ? s.groups : [...s.groups, o.name],
      middleware: [...s.middleware, ...(o.middleware ?? [])],
    },
  };
}

function routeSettings(s: RouteSettings, o: RouteOptions | undefined): RouteSettings {
  if (o === undefined) return s;
  return {
    ...s,
    ...defined({
      auth: toList(o.auth),
      permission: o.permission,
      rateLimit: o.rateLimit,
      cache: o.cache,
      csrf: o.csrf,
      bodyLimit: o.bodyLimit,
      bodyLimitAfterMiddleware: o.bodyLimitAfterMiddleware,
      timeout: o.timeout,
      admission: o.admission,
      body: o.body,
      csp: o.csp,
    }),
    middleware: [...s.middleware, ...(o.middleware ?? [])],
  };
}

const ROOT: Frame = {
  prefix: '',
  basePrefix: undefined,
  settings: { groups: [], locales: 'none', middleware: [] },
};

function collect(fn: (r: RouteBuilder) => void, module?: string): RouteEntry[] {
  const out: RouteEntry[] = [];
  const add = (frame: Frame, entry: Omit<RouteEntry, keyof RouteSettings | 'basePrefix' | 'module'>, o?: RouteOptions): void => {
    out.push({
      ...routeSettings(frame.settings, o),
      ...entry,
      basePrefix: frame.basePrefix ?? '',
      ...(module !== undefined ? { module } : {}),
    });
  };
  const handlerRoute =
    (frame: Frame, method: Method) =>
    (path: string, h: Handler, o?: RouteOptions): void => {
      if (typeof h !== 'function' && typeof (h as { handle?: unknown } | null)?.handle !== 'function') {
        throw routeError(`The handler of ${method} ${path} is not a function or an object with a handle() function`, { method, path });
      }
      add(frame, { kind: 'handler', method, path: joinPath(frame.prefix, path), handler: h, ...(o?.id !== undefined ? { id: o.id } : {}) }, o);
    };
  const builder = (frame: Frame): RouteBuilder => ({
    group: (o, inner) => inner(builder(mergeGroup(frame, o))),
    api: (o, inner) => {
      if (!/^[a-z0-9][a-z0-9.-]*$/.test(o.version)) {
        throw routeError(`API version "${o.version}" must match [a-z0-9][a-z0-9.-]*, for example v1`, { version: o.version });
      }
      inner(builder(mergeGroup(frame, { locales: 'none', ...o }, o)));
    },
    page: (path, page, o) =>
      add(frame, { kind: 'page', method: 'GET', path: joinPath(frame.prefix, path), page, ...(o?.id !== undefined ? { id: o.id } : {}) }, o),
    pages: (list) => {
      for (const { path, page, id, permission, ...meta } of list) {
        add(
          frame,
          { kind: 'page', method: 'GET', path: joinPath(frame.prefix, path), page, ...(id !== undefined ? { id } : {}), meta },
          permission !== undefined ? { permission } : undefined,
        );
      }
    },
    forward: ({ target, ...o }) => {
      if (!FORWARD_TARGET.test(target)) throw routeError(`Forward target "${target}" must be <app>.<process>, for example admin.serve`, { target });
      if (checkPrefix(o.prefix) === '') throw routeError('A forward route group needs a prefix such as /api', { target });
      const inner = mergeGroup(frame, { ...o, locales: 'none' });
      // The actor header carries the scope leaves of an API key. Any other auth,
      // such as an OAuth token, would reach the app process with every right of its user.
      const auth = inner.settings.auth;
      if (auth !== undefined && (auth.length === 0 || !auth.every((a) => FORWARD_AUTH.has(a)))) {
        throw routeError(`Forward target "${target}" takes auth 'session', 'api-key' or both, or no auth, not ${JSON.stringify(auth)}`, { target, auth });
      }
      const path = joinPath(inner.prefix, '/*');
      for (const method of FORWARD_METHODS) add(inner, { kind: 'forward', method, path, forward: { target } });
    },
    get: handlerRoute(frame, 'GET'),
    post: handlerRoute(frame, 'POST'),
    put: handlerRoute(frame, 'PUT'),
    patch: handlerRoute(frame, 'PATCH'),
    delete: handlerRoute(frame, 'DELETE'),
  });
  fn(builder(ROOT));
  const ids = new Set<string>();
  for (const r of out) {
    if (r.id === undefined) continue;
    if (ids.has(r.id)) throw routeError(`Two routes have the id "${r.id}"`, { id: r.id, module });
    ids.add(r.id);
  }
  return out;
}

/** Builds the route table of a project. */
export function routes(fn: (r: RouteBuilder) => void): RouteTable {
  return Object.freeze({ routes: Object.freeze(collect(fn)) });
}

/** Builds the route table of a module. Each route carries the module name. */
export function moduleRoutes(module: string, fn: (r: RouteBuilder) => void): ModuleRouteTable {
  return Object.freeze({ module, routes: Object.freeze(collect(fn, module)) });
}

/**
 * The limits of one route in the project config of a module. A strict object, so config never sets
 * the auth, the permission, the CSRF check or the middleware of a route.
 */
export const routeLimitsConfig = z.strictObject({
  /** A class of `http.admission.classes`, or a built-in class such as `critical`. */
  admission: z.string().min(1).optional(),
  /** A rate such as `60/min`, or the name of a `ratelimit` policy. */
  rateLimit: z.string().min(1).optional(),
  /** The largest request body, in bytes or as `1mb`. */
  bodyLimit: z.union([z.number().int().positive(), z.string().min(1)]).optional(),
  /** The longest time for a response, in milliseconds. */
  timeout: z.number().int().positive().optional(),
});
export type RouteLimits = z.infer<typeof routeLimitsConfig>;

/** The project config of the routes of one module. */
export interface RouteConfig {
  /** The limits of a route, by route id. They replace the limits of the module. */
  options?: Record<string, RouteLimits>;
  /** Replaces the prefix of each outermost group of the module. */
  prefix?: string;
  /** Route ids to remove. */
  disable?: string[];
  /** A new handler per route id. */
  replace?: Record<string, Handler>;
}

/** `limits` without every other key, so the auth and the middleware of a route always stay. */
function limitsOf({ admission, rateLimit, bodyLimit, timeout }: RouteLimits): Partial<RouteSettings> {
  return defined({ admission, rateLimit, bodyLimit, timeout });
}

/**
 * Applies the project config to a module route table: move the prefix, turn off routes, replace
 * handlers, set limits. An id that the table does not have throws `http.route.unknown`.
 */
export function applyRouteConfig(table: ModuleRouteTable, cfg: RouteConfig): ModuleRouteTable {
  const ids = new Set(table.routes.flatMap((r) => (r.id === undefined ? [] : [r.id])));
  const unknown = [...(cfg.disable ?? []), ...Object.keys(cfg.replace ?? {}), ...Object.keys(cfg.options ?? {})].filter((id) => !ids.has(id));
  if (unknown.length > 0) {
    throw new LaunchwrightError(
      'http.route.unknown',
      `Module "${table.module}" has no route with the id ${unknown.map((id) => `"${id}"`).join(', ')}. Known ids: ${[...ids].join(', ')}`,
      { context: { module: table.module, unknown } },
    );
  }
  const disabled = new Set(cfg.disable ?? []);
  const prefix = cfg.prefix === undefined ? undefined : checkPrefix(cfg.prefix);
  const out = table.routes
    .filter((r) => r.id === undefined || !disabled.has(r.id))
    .map((r): RouteEntry => {
      const limits = r.id !== undefined && cfg.options !== undefined && Object.hasOwn(cfg.options, r.id) ? cfg.options[r.id] : undefined;
      let next: RouteEntry = limits === undefined ? r : { ...r, ...limitsOf(limits) };
      const replacement = r.id !== undefined && cfg.replace !== undefined && Object.hasOwn(cfg.replace, r.id) ? cfg.replace[r.id] : undefined;
      if (replacement !== undefined) {
        if (r.kind !== 'handler') {
          throw new LaunchwrightError('http.route.replace', `Route "${r.id}" of module "${table.module}" is a page; only a handler route can be replaced`, {
            context: { module: table.module, id: r.id },
          });
        }
        next = { ...next, handler: replacement };
      }
      if (prefix !== undefined) {
        const rest = r.path.slice(r.basePrefix.length);
        next = {
          ...next,
          path: joinPath(prefix, rest === '' ? '/' : rest),
          ...(r.versionBase !== undefined ? { versionBase: `${prefix}${r.versionBase.slice(r.basePrefix.length)}` } : {}),
          basePrefix: prefix,
        };
      }
      return next;
    });
  return Object.freeze({ module: table.module, routes: Object.freeze(out) });
}
