import { errorBody, withHeaders } from './context.mts';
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
}

const DEFAULT_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

/**
 * Cross-origin resource sharing. A preflight (`OPTIONS` with `Access-Control-Request-Method`)
 * gets 204 from an allowed origin and 403 from any other origin. Other requests from an allowed
 * origin get the `Access-Control-Allow-*` headers. Use it as global middleware, so a preflight
 * that matches no route still gets an answer.
 */
export function cors(opts: CorsOptions): Middleware {
  const methods = (opts.methods ?? DEFAULT_METHODS).join(', ');
  const expose = opts.exposeHeaders ?? [RELEASE_HEADER];
  const allowed = (origin: string): boolean => opts.origins === '*' || opts.origins.includes(origin);
  return async (ctx, next) => {
    const origin = ctx.req.headers.get('origin');
    if (origin === null) return next();
    const isPreflight = ctx.req.method === 'OPTIONS' && ctx.req.headers.has('access-control-request-method');
    if (!allowed(origin)) {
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
        status: 204,
        headers: {
          ...common,
          'access-control-allow-methods': methods,
          ...(allowHeaders !== '' ? { 'access-control-allow-headers': allowHeaders } : {}),
          'access-control-max-age': String(opts.maxAge ?? 600),
        },
      });
    }
    const res = await next();
    return withHeaders(res, {
      ...common,
      ...(expose.length > 0 ? { 'access-control-expose-headers': expose.join(', ') } : {}),
    });
  };
}
