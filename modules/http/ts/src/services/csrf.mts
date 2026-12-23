import { safeEqual } from '@launchwrighthq/kernel';
import { errorBody, HttpError } from './context.mts';
import { readCookie } from './locale.mts';
import type { Middleware } from './middleware.mts';

export interface CsrfOptions {
  /** The cookie name. The default is `__Host-lw_csrf`. */
  cookie?: string;
  /** The request header that repeats the cookie value. The default is `x-csrf-token`. */
  header?: string;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/**
 * The double-submit cookie check. A safe request without the cookie gets a new token in the
 * cookie `__Host-lw_csrf` (`Secure`, `Path=/`, `SameSite=Lax`, readable by scripts). An unsafe
 * request that sends cookies must send the same token in the `x-csrf-token` header, or it gets 403.
 * A request without cookies carries no session, so it passes.
 */
export function csrf(opts: CsrfOptions = {}): Middleware {
  const cookie = opts.cookie ?? '__Host-lw_csrf';
  const header = opts.header ?? 'x-csrf-token';
  return async (ctx, next) => {
    const current = readCookie(ctx.req, cookie);
    if (SAFE.has(ctx.req.method)) {
      const res = await next();
      if (current !== undefined && current !== '') return res;
      const copy = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
      copy.headers.append('set-cookie', `${cookie}=${newToken()}; Path=/; Secure; SameSite=Lax`);
      return copy;
    }
    if (!ctx.req.headers.has('cookie')) return next();
    const sent = ctx.req.headers.get(header);
    if (current === undefined || current === '' || sent === null || !safeEqual(sent, current)) {
      return errorBody(403, 'http.csrf.invalid', `The ${header} header does not match the CSRF cookie`);
    }
    return next();
  };
}

export interface CsrfOriginOptions {
  /** More origins that may write, such as `https://app.example.com`. */
  origins?: readonly string[] | undefined;
  /** An origin whose host is the request host (`ctx.host`) may write. The default is true. */
  sameHost?: boolean | undefined;
  /** Hosts, such as `admin.example.com`, whose origins may write only with the `https` scheme. */
  httpsHosts?: readonly string[] | undefined;
}

/** The options of `csrfOrigin`. The server sets `upload` from the handler of the route. */
export interface CsrfOriginCheck extends CsrfOriginOptions {
  /**
   * True: the route takes a file, so a body that is not JSON passes. A cross-site form can send one
   * without a preflight, so such a write must name its origin: an allowed `Origin`, or
   * `Sec-Fetch-Site: same-origin`.
   */
  upload?: boolean;
}

/** An http or https origin as a URL, or null for `null` and any other value. */
function webOrigin(origin: string): URL | null {
  if (!URL.canParse(origin)) return null;
  const url = new URL(origin);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
}

/** True for `application/json` and any `application/<x>+json` type. */
function isJson(type: string): boolean {
  const base = (type.split(';')[0] ?? '').trim().toLowerCase();
  return base === 'application/json' || /^application\/[a-z0-9.+-]+\+json$/.test(base);
}

/** The origin rules of `csrfOrigin`, with lower case origins and hosts. */
interface OriginRules {
  allowed: ReadonlySet<string>;
  httpsHosts: ReadonlySet<string>;
  sameHost: boolean;
}

/** True when `origin` may write: an origin of `allowed`, or an origin of the request host. */
function originAllowed(origin: string, requestHost: string, rules: OriginRules): boolean {
  // The URL parser gives the host in lower case.
  const url = webOrigin(origin);
  if (url !== null && rules.httpsHosts.has(url.host) && url.protocol !== 'https:') return false;
  if (rules.allowed.has(origin.toLowerCase())) return true;
  return rules.sameHost && url !== null && url.host === requestHost.toLowerCase();
}

/**
 * The origin check of `csrf: 'origin'`, for clients that send no CSRF header. A write (`POST`,
 * `PUT`, `PATCH`, `DELETE`) gets 403 `http.csrf.origin` when its `Origin` is not the request host
 * (`ctx.host`, unless `sameHost` is false) or one of `origins`, when its host is one of
 * `httpsHosts` and its scheme is not `https`, or when `Sec-Fetch-Site` is `cross-site`. A write
 * with a body or a content type that is not JSON gets 415 `http.csrf.media_type`, because a
 * cross-site form cannot send JSON without a preflight. With `upload`, a body that is not JSON passes
 * when the request names its origin, and gets 403 `http.csrf.origin` when it does not.
 */
export function csrfOrigin(opts: CsrfOriginCheck = {}): Middleware {
  const rules: OriginRules = {
    allowed: new Set((opts.origins ?? []).map((o) => o.toLowerCase())),
    httpsHosts: new Set((opts.httpsHosts ?? []).map((h) => h.toLowerCase())),
    sameHost: opts.sameHost !== false,
  };
  return async (ctx, next) => {
    if (SAFE.has(ctx.req.method)) return next();
    const origin = ctx.req.headers.get('origin');
    if (origin !== null && !originAllowed(origin, ctx.host ?? ctx.url.host, rules)) {
      throw new HttpError(403, 'http.csrf.origin', 'This origin may not write here.');
    }
    const site = (ctx.req.headers.get('sec-fetch-site') ?? '').trim().toLowerCase();
    if (site === 'cross-site') {
      throw new HttpError(403, 'http.csrf.origin', 'A cross-site request may not write here.');
    }
    const type = ctx.req.headers.get('content-type');
    const length = ctx.req.headers.get('content-length');
    const hasBody = ctx.req.headers.has('transfer-encoding') || (length !== null && length.trim() !== '0');
    if ((type !== null || hasBody) && !isJson(type ?? '')) {
      if (opts.upload === true) {
        if (origin !== null || site === 'same-origin') return next();
        throw new HttpError(403, 'http.csrf.origin', 'An upload must send an Origin header.');
      }
      throw new HttpError(415, 'http.csrf.media_type', 'The request body must be JSON.');
    }
    return next();
  };
}
