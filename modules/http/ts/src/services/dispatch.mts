// One request of `buildHonoApp`: its container scope, its context, the middleware chains, the
// error body and the count in the metrics.
import { type App, type Clock, type Logger, errorCode, runWithTrace } from '@launchwrighthq/kernel';
import type { Context } from 'hono';
import { REQUEST } from '../tokens.mts';
import { ERROR_HEADERS, type ErrorBodyShaper, errorResponse, type RequestContext, shapeError, withHeaders } from './context.mts';
import type { LocaleResolver } from './locale.mts';
import { type HttpMetrics, type RequestStatusClass, type RequestVitals, statusClass } from './metrics.mts';
import { type Middleware, runChain } from './middleware.mts';
import { withRelease } from './release.mts';
import type { RouteEntry } from './routes.mts';
import type { SecurityHeaders } from './security-headers.mts';
import type { TenantFrame } from './tenant-frame.mts';
import { type RequestTrace, withRequestId } from './trace.mts';

/** The last step of a route: the handler, the page renderer or the forward. */
export type Final = (ctx: RequestContext) => Promise<Response>;

/** What every request of one Hono app shares. */
export interface DispatchParts {
  app: App;
  log: Logger;
  clock: Clock;
  resolver: LocaleResolver;
  /** The middleware of every request, before the chain of the route. */
  globalChain: readonly Middleware[];
  shaper: ErrorBodyShaper | undefined;
  metrics: HttpMetrics | undefined;
  vitals: RequestVitals | undefined;
  /** The release id that `x-lw-release` carries. */
  release: string;
  /** Adds the security headers of config `http.securityHeaders` to each answer. */
  security: SecurityHeaders;
  /** The trace of each request, from config `http.trace`. */
  trace: RequestTrace;
  /** Opens an empty tenant frame around each request. Undefined in an app without a database. */
  frame: TenantFrame | undefined;
}

/** Answers one request: `label` names the route in the metrics. */
export type Dispatch = (c: Context, route: RouteEntry | undefined, locale: string | undefined, chain: readonly Middleware[], final: Final, label?: string) => Promise<Response>;

/** The peer address that the runtime entry gives in `env`. */
function remoteAddress(env: unknown): string | undefined {
  const e = env as
    | {
        lwRemoteAddr?: string;
        incoming?: { socket?: { remoteAddress?: string } };
        requestContext?: { http?: { sourceIp?: string }; identity?: { sourceIp?: string } };
      }
    | undefined;
  return e?.lwRemoteAddr ?? e?.incoming?.socket?.remoteAddress ?? e?.requestContext?.http?.sourceIp ?? e?.requestContext?.identity?.sourceIp;
}

/** The raw request target that the Node entry gives in `env.incoming.url`. */
function rawTarget(env: unknown): string | undefined {
  const url = (env as { incoming?: { url?: unknown } } | undefined)?.incoming?.url;
  return typeof url === 'string' ? url : undefined;
}

/** The context of one request in `scope`. */
function requestContext(c: Context, route: RouteEntry | undefined, locale: string | undefined, scope: ReturnType<App['createScope']>, resolver: LocaleResolver): RequestContext {
  const url = new URL(c.req.url);
  const remoteAddr = remoteAddress(c.env);
  const target = rawTarget(c.env);
  return {
    req: c.req.raw,
    url,
    params: route === undefined ? {} : c.req.param(),
    query: Object.fromEntries(url.searchParams),
    locale: locale ?? resolver.resolve(c.req.raw),
    host: url.host,
    ...(remoteAddr !== undefined ? { remoteAddr } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(typeof c.env === 'object' && c.env !== null ? { env: c.env as Record<string, unknown> } : {}),
    container: scope,
    ...(route !== undefined ? { route } : {}),
    vars: new Map(),
    get: (t) => scope.get(t),
  };
}

/** Counts one answer in the metrics and the vitals line. A failure is logged and never changes the response. */
function count(parts: DispatchParts, route: string, method: string, status: number, startedAt: number): void {
  try {
    parts.metrics?.request({ route, method, status });
    parts.vitals?.noteRequest(statusClass(status) as RequestStatusClass, parts.clock.now() - startedAt);
  } catch (err) {
    parts.log.error('http.metrics.failed', { error: errorCode(err), route });
  }
}

/** Runs the global chain, then the route chain and `final`. Any error becomes an error answer, shaped by `HTTP_ERROR_BODY`. */
async function answer(parts: DispatchParts, ctx: RequestContext, chain: readonly Middleware[], final: Final): Promise<Response> {
  const fail = (err: unknown): Response => {
    const headers = ctx.vars.get(ERROR_HEADERS) as Record<string, string> | undefined;
    const res = errorResponse(err, parts.log, ctx);
    return headers === undefined ? res : withHeaders(res, headers);
  };
  const inner = async (): Promise<Response> => {
    try {
      return await runChain(chain, ctx, () => final(ctx));
    } catch (err) {
      return fail(err);
    }
  };
  let res: Response;
  try {
    res = await runChain(parts.globalChain, ctx, inner);
  } catch (err) {
    res = fail(err);
  }
  if (parts.shaper === undefined) return res;
  try {
    return await shapeError(res, ctx, parts.shaper);
  } catch (err) {
    // A broken shaper keeps the default body, so the caller still gets the error code.
    parts.log.error('http.error_body.failed', { error: errorCode(err), path: ctx.route?.path ?? 'unmatched' });
    return res;
  }
}

/**
 * The dispatch of one Hono app. Each request gets its own container scope with `REQUEST` bound;
 * the scope is disposed after the response. Each request runs inside its trace, so its log lines
 * carry `requestId` and `traceId`. In an app with a database, it also runs inside its own empty
 * tenant frame, which `tenantMiddleware` or `attachSession` fills. Every answer carries `x-lw-release`, `x-request-id` and the
 * security headers.
 */
export function makeDispatch(parts: DispatchParts): Dispatch {
  return async (c, route, locale, chain, final, label = route?.path ?? 'unmatched') => {
    const scope = parts.app.createScope();
    const ctx = requestContext(c, route, locale, scope, parts.resolver);
    const trace = parts.trace(ctx.req.headers, ctx.remoteAddr);
    scope.instance(REQUEST, ctx);
    const run = (): Promise<Response> => dispatchIn(parts, ctx, chain, final, label);
    const res = await runWithTrace(trace, () => (parts.frame === undefined ? run() : parts.frame(run)));
    return withRequestId(withRelease(parts.security(res, route), parts.release), trace.requestId);
  };
}

/** Answers the request, disposes its scope and counts the answer. */
async function dispatchIn(parts: DispatchParts, ctx: RequestContext, chain: readonly Middleware[], final: Final, label: string): Promise<Response> {
  const startedAt = parts.clock.now();
  let res: Response;
  try {
    res = await answer(parts, ctx, chain, final);
  } finally {
    try {
      await ctx.container.dispose();
    } catch (err) {
      parts.log.error('http.scope.dispose', { error: errorCode(err), path: ctx.route?.path ?? 'unmatched' });
    }
  }
  count(parts, label, ctx.req.method, res.status, startedAt);
  return res;
}
