// The `fetch` of a demo build: a same-origin call on an API path goes to the recorded answers of
// `demoFetch`, and every other call (assets, other origins) to the real `fetch`.

export interface DemoRouteOptions {
  /** The API paths, as the `apiPattern` of the example entry. */
  api: RegExp;
  /** The `demoFetch` of the fixtures. */
  demo: typeof fetch;
  real: typeof fetch;
  /** The origin of the page. */
  origin: string;
}

function urlOf(input: string | URL | Request, origin: string): URL {
  if (input instanceof URL) return input;
  return new URL(typeof input === 'string' ? input : input.url, origin);
}

/** True when `url` is a same-origin call on an API path. */
export function isApiCall(url: URL, opts: Pick<DemoRouteOptions, 'api' | 'origin'>): boolean {
  return url.origin === opts.origin && opts.api.test(url.pathname);
}

/** The `fetch` that sends each API call to `demo` and every other call to `real`. */
export function routeDemoFetch(opts: DemoRouteOptions): typeof fetch {
  const routed = (input: string | URL | Request, init?: RequestInit): Promise<Response> =>
    isApiCall(urlOf(input, opts.origin), opts) ? opts.demo(input, init) : opts.real(input, init);
  return routed as typeof fetch;
}
