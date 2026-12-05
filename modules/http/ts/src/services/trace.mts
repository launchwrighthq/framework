// The trace of each request: `buildHonoApp` reads `traceparent` and `x-request-id`, runs the
// request inside the trace, and answers with `x-request-id`.
import { startTrace, type TraceContext, z } from '@launchwrighthq/kernel';
import { type Cidr, inCidr, parseCidr, parseIp, unmapIp } from './address.mts';
import { expandTrustedProxies } from './client-ip.mts';
import { withHeaders } from './context.mts';

/** The request id header, on each request from a trusted peer and on each answer. */
export const REQUEST_ID_HEADER = 'x-request-id';

/** The W3C trace context header. */
export const TRACEPARENT_HEADER = 'traceparent';

/**
 * Config section `http.trace`. `accept` says whose `traceparent` and `x-request-id` the app
 * continues: `proxy` (a peer in `http.trustedProxies`), `always` (any peer, for an app that only a
 * private network reaches) or `never`. Any other request starts a new trace and a new request id.
 */
export const traceConfig = z.strictObject({ accept: z.enum(['proxy', 'always', 'never']).default('proxy') }).prefault({});
export type TraceConfig = z.infer<typeof traceConfig>;

/** The trace of one request from its headers and its peer address. */
export type RequestTrace = (headers: Headers, peer: string | undefined) => TraceContext;

/** True when `peer` is in one of the `trusted` ranges. */
function peerIn(peer: string | undefined, trusted: readonly Cidr[]): boolean {
  const ip = peer === undefined ? null : parseIp(peer);
  if (ip === null) return false;
  const plain = unmapIp(ip);
  return trusted.some((r) => inCidr(plain, r));
}

/** The request trace of config `cfg`, with `trustedProxies` of section `http`. */
export function requestTrace(cfg: TraceConfig, trustedProxies: readonly string[]): RequestTrace {
  const trusted = expandTrustedProxies(trustedProxies).map(parseCidr);
  return (headers, peer) => {
    const accept = cfg.accept === 'always' || (cfg.accept === 'proxy' && peerIn(peer, trusted));
    if (!accept) return startTrace({ newRequestId: true });
    return startTrace({ parent: headers.get(TRACEPARENT_HEADER), requestId: headers.get(REQUEST_ID_HEADER), newRequestId: true });
  };
}

/** The response with `x-request-id`. A response with immutable headers becomes a copy. */
export function withRequestId(res: Response, requestId: string | undefined): Response {
  if (requestId === undefined || res.headers.has(REQUEST_ID_HEADER)) return res;
  try {
    res.headers.set(REQUEST_ID_HEADER, requestId);
    return res;
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    return withHeaders(res, { [REQUEST_ID_HEADER]: requestId });
  }
}
