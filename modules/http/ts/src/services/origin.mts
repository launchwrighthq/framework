import { safeEqual } from '@launchwrighthq/kernel';
import { ORIGIN_VERIFIED } from './client-ip.mts';
import { HttpError } from './context.mts';
import type { Middleware } from './middleware.mts';

export interface OriginAuthOptions {
  /** The request header that the edge adds. Default: `x-origin-auth`. */
  header?: string;
  /** The accepted values. Two values let a rotation run without a gap. */
  secrets: readonly string[];
  /** The path prefixes that must carry the header. Default: `['/']`, every path. */
  paths?: readonly string[];
  /** Path prefixes that are reached direct, such as a webhook of a provider. They win over `paths`. */
  exempt?: readonly string[];
}

/** True when `path` is `prefix` or lies under it. `/` covers every path. */
function under(path: string, prefix: string): boolean {
  if (prefix === '/') return true;
  const base = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  return path === base || path.startsWith(`${base}/`);
}

/**
 * Origin auth from the edge. The edge adds a shared secret header to each request it sends on. A
 * request to a guarded path without a matching value gets 403 `http.origin.denied`, so a caller
 * that found the origin address cannot skip the edge. Each value is compared with `safeEqual`. A
 * valid request sets `ctx.vars` `http.origin.verified`, and `clientIp` then trusts `X-Forwarded-Host`.
 */
export function originAuth(opts: OriginAuthOptions): Middleware {
  const header = opts.header ?? 'x-origin-auth';
  const paths = opts.paths ?? ['/'];
  const exempt = opts.exempt ?? [];
  return async (ctx, next) => {
    const sent = ctx.req.headers.get(header);
    const valid = sent !== null && sent !== '' && opts.secrets.reduce((ok, secret) => safeEqual(sent, secret) || ok, false);
    if (valid) {
      ctx.vars.set(ORIGIN_VERIFIED, true);
      return next();
    }
    const path = ctx.url.pathname;
    if (exempt.some((p) => under(path, p)) || !paths.some((p) => under(path, p))) return next();
    throw new HttpError(403, 'http.origin.denied', 'The request did not come through the edge.');
  };
}
