import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { RequestContext } from './context.mts';

/**
 * A middleware gets the request context and `next`. It returns the response of `next()`, a changed
 * copy of it, or its own response without a call to `next()`.
 */
export type Middleware = (ctx: RequestContext, next: () => Promise<Response>) => Promise<Response>;

/** Declares a middleware. It gives the function back with its type checked. */
export function middleware(fn: Middleware): Middleware {
  return fn;
}

/** Runs the middleware in order, then `last`. A middleware that calls `next()` twice throws `http.middleware.next`. */
export function runChain(list: readonly Middleware[], ctx: RequestContext, last: () => Promise<Response>): Promise<Response> {
  const step = (i: number): Promise<Response> => {
    const mw = list[i];
    if (mw === undefined) return last();
    let called = false;
    return mw(ctx, () => {
      if (called) {
        return Promise.reject(new LaunchwrightError('http.middleware.next', 'A middleware called next() more than once'));
      }
      called = true;
      return step(i + 1);
    });
  };
  return step(0);
}
