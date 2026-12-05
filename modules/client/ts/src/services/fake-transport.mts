// A fake transport for the API client: answers calls from handlers in memory, so a screen runs in
// a test, a story or a dev page without a server.
import type { FetchFn } from './fetch.mts';

/** A call as the handler sees it. `body` is the parsed JSON body, or the text, or undefined. */
export interface FakeCall {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
}

/** A handler gives a value (sent as JSON with status 200), a `Response`, or throws. */
export type FakeHandler = (call: FakeCall) => unknown | Response | Promise<unknown | Response>;

export interface FakeTransport {
  /** Pass as `fetch` of `createApiClient` or `createClientFetch`. */
  fetch: FetchFn;
  /** Every call, in order. */
  readonly calls: FakeCall[];
  /** Adds or replaces the handler of `"<METHOD> <path>"`, for example `"GET /v1/me"`. */
  on(route: string, handler: FakeHandler): FakeTransport;
}

/** A JSON error answer in the shape of the `http` module: `{ error: { code, message } }`. */
export function fakeError(status: number, code: string, message = code, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/**
 * A transport over `handlers`, keyed `"<METHOD> <path>"`. A path segment `:name` matches any value.
 * A call with no handler answers 404 `fake.not_found`.
 */
export function fakeTransport(handlers: Record<string, FakeHandler> = {}): FakeTransport {
  const routes = new Map<string, FakeHandler>(Object.entries(handlers));
  const calls: FakeCall[] = [];
  const find = (method: string, path: string): FakeHandler | undefined => {
    const exact = routes.get(`${method} ${path}`);
    if (exact !== undefined) return exact;
    const parts = path.split('/');
    for (const [key, handler] of routes) {
      const [m, p = ''] = key.split(' ');
      const want = p.split('/');
      if (m === method && want.length === parts.length && want.every((w, i) => w.startsWith(':') || w === parts[i])) return handler;
    }
    return undefined;
  };
  const transport: FakeTransport = {
    calls,
    on(route, handler) {
      routes.set(route, handler);
      return transport;
    },
    async fetch(url, init) {
      const u = new URL(url, 'http://fake.localhost');
      const method = (init.method ?? 'GET').toUpperCase();
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((v, k) => {
        headers[k] = v;
      });
      const text = typeof init.body === 'string' ? init.body : init.body == null ? '' : await new Response(init.body).text();
      let body: unknown;
      if (text !== '') {
        try {
          body = JSON.parse(text);
        } catch (err) {
          if (!(err instanceof SyntaxError)) throw err;
          body = text;
        }
      }
      const call: FakeCall = { method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers, body };
      calls.push(call);
      const handler = find(method, u.pathname);
      if (handler === undefined) return fakeError(404, 'fake.not_found', `No fake handler for ${method} ${u.pathname}`);
      const out = await handler(call);
      if (out instanceof Response) return out;
      return new Response(out === undefined ? null : JSON.stringify(out), { status: out === undefined ? 204 : 200, headers: { 'content-type': 'application/json' } });
    },
  };
  return transport;
}
