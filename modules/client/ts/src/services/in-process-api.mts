// The API of a server render: a fetch that calls the Hono app of the same process, with the
// cookie, the language and the forwarded headers of the incoming request. No socket opens.
import type { RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { GeneratedClientOptions } from './api.mts';
import type { FetchFn } from './fetch.mts';
import type { RawApi, RootModule } from './page.mts';
import { requestState } from './request-state.mts';

/** Answers one request in the same process, such as `inProcessFetch(app)` of `http`. */
export type InProcessCall = (req: Request) => Promise<Response>;

/** The headers of the incoming request that each inner call carries. Every `x-forwarded-*` header joins them. */
export const FORWARDED_HEADERS: readonly string[] = ['cookie', 'accept-language'];

const SET_COOKIES_KEY = 'client.ssr.setCookies';

/** The `Set-Cookie` values of the inner calls of the current request render. The renderer copies them to the document. */
export function collectedCookies(): string[] {
  return requestState<string[]>(SET_COOKIES_KEY, () => []);
}

function forwards(name: string): boolean {
  return FORWARDED_HEADERS.includes(name) || name.startsWith('x-forwarded-');
}

/** The headers of an inner call: its own, then the forwarded headers of the incoming request that it does not set. */
function innerHeaders(incoming: Request, own: HeadersInit | undefined): Headers {
  const headers = new Headers(own);
  incoming.headers.forEach((value, name) => {
    if (forwards(name) && !headers.has(name)) headers.set(name, value);
  });
  return headers;
}

/**
 * A fetch for the API client of a server render. A relative URL resolves against the request
 * origin. A URL of another origin throws `client.api.origin`: the reader's cookie must not leave
 * the app. Each `Set-Cookie` of an answer goes to `collectedCookies()`.
 */
export function inProcessApiFetch(ctx: RequestContext, call: InProcessCall): FetchFn {
  return async (input, init) => {
    const url = new URL(input, ctx.url.origin);
    if (url.origin !== ctx.url.origin) {
      throw new LaunchwrightError('client.api.origin', `A server render can call only its own app, not ${url.origin}`, { context: { url: url.href } });
    }
    const res = await call(new Request(url, { ...init, headers: innerHeaders(ctx.req, init?.headers) }));
    collectedCookies().push(...res.headers.getSetCookie());
    return res;
  };
}

/**
 * The default `api(ctx)` of a server render: `root.createApi` over the in-process fetch, or a
 * `RawApi` when the root module has no `createApi`.
 */
export function inProcessApi(ctx: RequestContext, call: InProcessCall, root?: Pick<RootModule, 'createApi'>): unknown {
  const fetch = inProcessApiFetch(ctx, call);
  if (root?.createApi !== undefined) {
    const opts: GeneratedClientOptions = { baseUrl: ctx.url.origin, fetch };
    return root.createApi(opts);
  }
  const raw: RawApi = { fetch: (path, init) => fetch(path, init ?? {}) };
  return raw;
}
