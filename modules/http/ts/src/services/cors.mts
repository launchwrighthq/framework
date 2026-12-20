import { LaunchwrightError } from '@launchwrighthq/kernel';
import { ERROR_HEADERS, errorBody, withHeaders } from './context.mts';
import type { Middleware } from './middleware.mts';
import { RELEASE_HEADER } from './release.mts';

export interface CorsOptions {
  /** The allowed origins, such as `https://app.example.com`, or `*` for any origin. */
  origins: readonly string[] | '*';
  /** The allowed methods. The default is GET, HEAD, POST, PUT, PATCH, DELETE. */
  methods?: readonly string[] | undefined;
  /** The allowed request headers. The default allows the headers that the preflight asks for. */
  headers?: readonly string[] | undefined;
  /** Response headers that the browser may read. The default is `x-lw-release`. */
  exposeHeaders?: readonly string[] | undefined;
  /** Allow cookies and the `Authorization` header. */
  credentials?: boolean | undefined;
  /** How long the browser may keep a preflight answer, in seconds. The default is 600. */
  maxAge?: number | undefined;
  /** The status of a granted preflight, 200 to 299. The default is 204. */
  preflightStatus?: number | undefined;
  /**
   * The answer to an `OPTIONS` request with no grant: no `Origin`, an origin outside `origins`, or
   * no `Access-Control-Request-Method`. `refuse` (the default): 403 `http.cors.origin` for a
   * preflight from another origin, and the route answers the rest. `empty`: `preflightStatus`
   * with no CORS headers.
   */
  ungranted?: 'refuse' | 'empty' | undefined;
  /** Also send the grant headers on the error answer of a later step that throws. The default is false. */
  grantErrors?: boolean | undefined;
}

/** CORS rules for the request paths that start with one of `paths`, such as `/v1/` or `/mcp`. */
export interface CorsPathRule extends CorsOptions {
  paths: readonly string[];
}

const DEFAULT_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

/** The status of a preflight answer. A status outside 200 to 299 throws `http.cors.invalid`. */
function preflightStatus(status: number | undefined): number {
  const value = status ?? 204;
  if (Number.isInteger(value) && value >= 200 && value <= 299) return value;
  throw new LaunchwrightError('http.cors.invalid', `CORS preflightStatus ${value} must be a whole number from 200 to 299`, { context: { status: value } });
}

/**
 * Cross-origin resource sharing. A preflight (`OPTIONS` with `Access-Control-Request-Method`)
 * gets `preflightStatus` from an allowed origin and 403 from any other origin. Other requests
 * from an allowed origin get the `Access-Control-Allow-*` headers. Use it as global middleware,
 * so a preflight that matches no route still gets an answer.
 */
export function cors(opts: CorsOptions): Middleware {
  const methods = (opts.methods ?? DEFAULT_METHODS).join(', ');
  const expose = opts.exposeHeaders ?? [RELEASE_HEADER];
  const status = preflightStatus(opts.preflightStatus);
  const allowed = (origin: string): boolean => opts.origins === '*' || opts.origins.includes(origin);
  return async (ctx, next) => {
    const origin = ctx.req.headers.get('origin');
    const isOptions = ctx.req.method === 'OPTIONS';
    const isPreflight = isOptions && ctx.req.headers.has('access-control-request-method');
    const granted = origin !== null && allowed(origin);
    if (opts.ungranted === 'empty' && isOptions && !(granted && isPreflight)) return new Response(null, { status });
    if (origin === null) return next();
    if (!granted) {
      return isPreflight ? errorBody(403, 'http.cors.origin', 'The origin is not allowed') : next();
    }
    const common: Record<string, string> = {
      'access-control-allow-origin': opts.origins === '*' && opts.credentials !== true ? '*' : origin,
      vary: 'Origin',
      ...(opts.credentials === true ? { 'access-control-allow-credentials': 'true' } : {}),
    };
    if (isPreflight) {
      const requested = ctx.req.headers.get('access-control-request-headers');
      const allowHeaders = opts.headers !== undefined ? opts.headers.join(', ') : (requested ?? '');
      return new Response(null, {
        status,
        headers: {
          ...common,
          'access-control-allow-methods': methods,
          ...(allowHeaders !== '' ? { 'access-control-allow-headers': allowHeaders } : {}),
          'access-control-max-age': String(opts.maxAge ?? 600),
        },
      });
    }
    const grant = { ...common, ...(expose.length > 0 ? { 'access-control-expose-headers': expose.join(', ') } : {}) };
    if (opts.grantErrors === true) ctx.vars.set(ERROR_HEADERS, grant);
    return withHeaders(await next(), grant);
  };
}

/** The first rule of `rules` with a prefix of `path`, or undefined. */
export function corsRuleFor<R extends { readonly paths: readonly string[] }>(rules: readonly R[], path: string): R | undefined {
  return rules.find((rule) => rule.paths.some((prefix) => path.startsWith(prefix)));
}

/** The CORS rules of a path rule list: the first rule that matches the request path applies. Another path gets no CORS headers. */
export function corsByPath(rules: readonly CorsPathRule[]): Middleware {
  const built = rules.map((rule) => ({ paths: rule.paths, run: cors(rule) }));
  return (ctx, next) => {
    const rule = corsRuleFor(built, ctx.url.pathname);
    return rule === undefined ? next() : rule.run(ctx, next);
  };
}
