import { HttpError } from './context.mts';
import type { Middleware } from './middleware.mts';

/** A backslash, an encoded slash or backslash, or an empty segment. */
const AMBIGUOUS = /\\|%5c|%2f|\/\//i;

/** A `.` or `..` segment, raw or percent-encoded. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/** True when two readers of the path (a proxy rule and the router) could disagree on it. */
export function isAmbiguousPath(target: string): boolean {
  const path = target.split(/[?#]/, 1)[0] ?? '';
  return !path.startsWith('/') || AMBIGUOUS.test(path) || path.split('/').some((s) => DOT_SEGMENT.test(s));
}

/**
 * Refuses a request whose path a proxy and the router could read in two ways: a backslash, an
 * encoded slash or backslash (`%2f`, `%5c`), an empty segment (`//`), or a `.` or `..` segment, raw
 * or encoded. It answers 400 `http.path.ambiguous`, so the app routes on the bytes that the proxy
 * matched. It reads the raw target when the runtime gives it (`ctx.target` on Node), else the URL path.
 */
export function strictPath(): Middleware {
  return async (ctx, next) => {
    if (isAmbiguousPath(ctx.target ?? ctx.url.pathname)) {
      throw new HttpError(400, 'http.path.ambiguous', 'The request path is ambiguous.');
    }
    return next();
  };
}
