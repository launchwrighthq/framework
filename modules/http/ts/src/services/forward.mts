// The final step of a forward route: it sends the request to the app process and
// streams the answer back. The route chain ran the session, origin and rate-limit checks before it.
import { type Clock, currentTrace, formatTraceparent, LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import type { HttpConfig } from '../config.mts';
import type { ForwardAuthDriver } from '../drivers/forward-auth/contract.mts';
import { HttpError, type RequestContext } from './context.mts';
import type { ForwardAuthManager } from './forward-auth.mts';
import type { RouteEntry } from './routes.mts';
import { REQUEST_ID_HEADER, TRACEPARENT_HEADER } from './trace.mts';

/** The headers that belong to one connection. A proxy never passes them on (RFC 9110 7.6.1). */
const HOP_HEADERS = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

/** The client headers that Node sets itself, so a client cannot forge them. The forward auth driver owns more. */
const OWNED_HEADERS = ['host', 'content-length', 'accept-encoding', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip'];

const BODYLESS = new Set(['GET', 'HEAD']);

/** Removes the hop headers and each header that `connection` names. */
function dropHopHeaders(headers: Headers): void {
  for (const name of (headers.get('connection') ?? '').split(',')) {
    if (name.trim() !== '') headers.delete(name.trim());
  }
  for (const name of HOP_HEADERS) headers.delete(name);
}

/** The headers for the app process: the client headers without the owned ones, then the forwarded and actor headers. */
function upstreamHeaders(ctx: RequestContext, actor: Record<string, string>, owned: readonly string[]): Headers {
  const headers = new Headers(ctx.req.headers);
  dropHopHeaders(headers);
  for (const name of [...OWNED_HEADERS, ...owned]) headers.delete(name);
  // An identity body keeps the bytes and the content-length of the answer as the app sent them.
  headers.set('accept-encoding', 'identity');
  if (ctx.ip !== undefined) headers.set('x-forwarded-for', ctx.ip);
  headers.set('x-forwarded-host', ctx.host ?? ctx.url.host);
  headers.set('x-forwarded-proto', ctx.url.protocol.slice(0, -1));
  for (const [name, value] of Object.entries(actor)) headers.set(name, value);
  setTraceHeaders(headers);
  return headers;
}

/** Replaces the trace headers of the client with the trace of this request, so the app process continues it. */
function setTraceHeaders(headers: Headers): void {
  headers.delete(TRACEPARENT_HEADER);
  headers.delete(REQUEST_ID_HEADER);
  const trace = currentTrace();
  if (trace === undefined) return;
  headers.set(TRACEPARENT_HEADER, formatTraceparent(trace));
  if (trace.requestId !== undefined) headers.set(REQUEST_ID_HEADER, trace.requestId);
}

/** The answer for the client: the status, the body stream and each header except the hop headers. */
function clientResponse(res: Response): Response {
  const headers = new Headers(res.headers);
  dropHopHeaders(headers);
  if (headers.has('content-encoding')) {
    // fetch decodes an encoded body, so the encoding and the length no longer apply.
    headers.delete('content-encoding');
    headers.delete('content-length');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** The abort signal of the call: the route timeout and the client that goes away. */
function callSignal(ctx: RequestContext): AbortSignal | undefined {
  const signals = [ctx.signal, ctx.req.signal].filter((s): s is AbortSignal => s !== undefined);
  return signals.length === 0 ? undefined : AbortSignal.any(signals);
}

/** The default forward auth driver. A build error names the route and keeps its code, such as `http.forward.key`. */
function authDriver(auth: ForwardAuthManager, route: RouteEntry, where: Record<string, string>): ForwardAuthDriver {
  try {
    return auth.driver();
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError)) throw cause;
    throw new LaunchwrightError(cause.code, `Route ${route.method} ${route.path} forwards to "${where.target ?? ''}", but its forward auth driver fails: ${cause.message}`, { cause, context: where });
  }
}

/** What the final step of a forward route needs besides the route and the config. */
export interface ForwardDeps {
  clock: Clock;
  log: Logger;
  auth: ForwardAuthManager;
}

/**
 * The final step of a forward route. Throws `http.forward.target` when config `http.forward.targets`
 * has no address for the target, and the error of the forward auth driver, such as
 * `http.forward.key` of `hmac` when config `http.forward.key` is not set. A call that fails answers
 * 502 `http.forward.unreachable`.
 */
export function forwardFinal(route: RouteEntry, cfg: HttpConfig['forward'], deps: ForwardDeps): (ctx: RequestContext) => Promise<Response> {
  const { clock, log } = deps;
  const target = route.forward?.target ?? '';
  const base = cfg.targets[target];
  const where = { method: route.method, path: route.path, target };
  if (base === undefined) {
    throw new LaunchwrightError('http.forward.target', `Route ${route.method} ${route.path} forwards to "${target}", but http.forward.targets has no address for it`, { context: where });
  }
  const auth = authDriver(deps.auth, route, where);
  return async (ctx) => {
    const method = ctx.req.method;
    const path = `${ctx.url.pathname}${ctx.url.search}`;
    const headers = upstreamHeaders(ctx, auth.headers({ method, path, actor: ctx.actor, nowMs: clock.now() }), auth.owned);
    const body = BODYLESS.has(method) ? null : ctx.req.body;
    const signal = callSignal(ctx);
    let res: Response;
    try {
      res = await fetch(new URL(path, base), { method, headers, body, redirect: 'manual', ...(signal !== undefined ? { signal } : {}), duplex: 'half' } as RequestInit);
    } catch (cause) {
      log.warn('http.forward.failed', { target, path: ctx.url.pathname, error: messageOf(cause) });
      throw new HttpError(502, 'http.forward.unreachable', `The app process "${target}" did not answer`, { cause, context: { target } });
    }
    return clientResponse(res);
  };
}
