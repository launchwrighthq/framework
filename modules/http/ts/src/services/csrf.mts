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
      const copy = new Response(res.body, res);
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
  /** More origins that may write, such as `https://app.example.com`. The request host is always allowed. */
  origins?: readonly string[];
}

/** The `host` of an http or https origin, lower case, or null for `null` and any other value. */
function originHost(origin: string): string | null {
  if (!URL.canParse(origin)) return null;
  const url = new URL(origin);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.host.toLowerCase() : null;
}

/** True for `application/json` and any `application/<x>+json` type. */
function isJson(type: string): boolean {
  const base = (type.split(';')[0] ?? '').trim().toLowerCase();
  return base === 'application/json' || /^application\/[a-z0-9.+-]+\+json$/.test(base);
}

/**
 * The origin check of `csrf: 'origin'`, for clients that send no CSRF header. A write (`POST`,
 * `PUT`, `PATCH`, `DELETE`) gets 403 `http.csrf.origin` when its `Origin` is not the request host
 * (`ctx.host`) or one of `origins`, or when `Sec-Fetch-Site` is `cross-site`. A write with a body
 * or a content type that is not JSON gets 415 `http.csrf.media_type`, because a cross-site form
 * cannot send JSON without a preflight.
 */
export function csrfOrigin(opts: CsrfOriginOptions = {}): Middleware {
  const allowed = new Set((opts.origins ?? []).map((o) => o.toLowerCase()));
  return async (ctx, next) => {
    if (SAFE.has(ctx.req.method)) return next();
    const origin = ctx.req.headers.get('origin');
    if (origin !== null) {
      const host = originHost(origin);
      const same = host !== null && host === (ctx.host ?? ctx.url.host).toLowerCase();
      if (!same && !allowed.has(origin.toLowerCase())) throw new HttpError(403, 'http.csrf.origin', 'This origin may not write here.');
    }
    if ((ctx.req.headers.get('sec-fetch-site') ?? '').trim().toLowerCase() === 'cross-site') {
      throw new HttpError(403, 'http.csrf.origin', 'A cross-site request may not write here.');
    }
    const type = ctx.req.headers.get('content-type');
    const length = ctx.req.headers.get('content-length');
    const hasBody = ctx.req.headers.has('transfer-encoding') || (length !== null && length.trim() !== '0');
    if ((type !== null || hasBody) && !isJson(type ?? '')) {
      throw new HttpError(415, 'http.csrf.media_type', 'The request body must be JSON.');
    }
    return next();
  };
}
