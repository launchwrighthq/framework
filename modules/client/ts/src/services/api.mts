// The API client of client code: the typed client that `lw contract` generates (`api.gen.mts`),
// with credentials, CSRF, auth, locale and client headers, the release signal and one error type.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { CLIENT_HEADER, type ClientSurface, clientHeaderValue, type UpdateGate } from './client-version.mts';
import { type ClientApiError, type ClientFetchOptions, createClientFetch, type FetchFn, toClientError } from './fetch.mts';
import { platform } from './platform.mts';
import type { ReleaseWatch } from './release.mts';

/** The options of `createClient` in `api.gen.mts`. */
export interface GeneratedClientOptions {
  baseUrl: string;
  fetch?: FetchFn;
}

export interface ApiClientOptions<A> extends ClientFetchOptions {
  /** `createClient` of the generated `api.gen.mts`. */
  create: (opts: GeneratedClientOptions) => A;
  /** The API origin. Default `''`: the same origin as the page. */
  baseUrl?: string;
  /** A bearer token, for a client that stores tokens (a native app). A browser uses the session cookie. */
  token?: () => string | undefined | Promise<string | undefined>;
  /** The locale, sent as `Accept-Language`. */
  locale?: () => string | undefined;
  /** Sees each refusal and network failure, for example to show the sign-in screen on `auth`. */
  onError?: (err: ClientApiError) => void;
  /** Reads `x-lw-release` of each response. */
  release?: ReleaseWatch;
  /** Sees each `426 client.outdated` refusal, for the update screen. */
  update?: UpdateGate;
  /**
   * The surface that `x-lw-client` names: `cli` for a CLI client. Default: the `os` of a platform
   * with `native`. A web, Telegram or PWA client sends no `x-lw-client`.
   */
  surface?: ClientSurface;
}

/** The surface of `x-lw-client`, or undefined for a browser host. Throws `client.surface` for a native platform with no `os`. */
function clientSurface(given: ClientSurface | undefined): ClientSurface | undefined {
  if (given !== undefined) return given;
  const host = platform();
  if (host.native !== true) return undefined;
  if (host.os === undefined) {
    throw new LaunchwrightError('client.surface', 'The native platform names no os. Set Platform.os to ios or android, or pass createApiClient({ surface }).');
  }
  return host.os;
}

type Mapper = (err: unknown) => unknown;

/** Wraps each function of the generated client tree so its rejections go through `map`. */
function wrapCalls<A>(node: A, map: Mapper): A {
  if (typeof node === 'function') {
    const fn = node as (...args: unknown[]) => unknown;
    return ((...args: unknown[]) =>
      Promise.resolve()
        .then(() => fn(...args))
        .catch((err: unknown) => {
          throw map(err);
        })) as A;
  }
  if (typeof node === 'object' && node !== null && Object.getPrototypeOf(node) === Object.prototype) {
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, wrapCalls(value, map)])) as A;
  }
  return node;
}

/**
 * The typed API client for client code. Each call sends the session cookie, the CSRF header on
 * unsafe methods, `Authorization: Bearer` when `token` gives one and `Accept-Language` when
 * `locale` gives one, and `x-lw-client` for a native or CLI client. A refusal or a network failure rejects with `ClientApiError`, whose `kind`
 * says what failed (`auth`, `forbidden`, `not_found`, `invalid`, `rate_limited`, `server`, `network`).
 */
export function createApiClient<A>(opts: ApiClientOptions<A>): A {
  const fetch = createClientFetch({
    ...opts,
    headers: async () => {
      const out: Record<string, string> = {};
      const token = await opts.token?.();
      if (token !== undefined && token !== '') out.authorization = `Bearer ${token}`;
      const locale = opts.locale?.();
      if (locale !== undefined && locale !== '') out['accept-language'] = locale;
      const surface = clientSurface(opts.surface);
      if (surface !== undefined) out[CLIENT_HEADER] = clientHeaderValue(surface);
      return { ...out, ...(opts.headers === undefined ? {} : await opts.headers()) };
    },
    onResponse: (res) => {
      opts.release?.observeResponse(res);
      opts.onResponse?.(res);
    },
  });
  const client = opts.create({ baseUrl: opts.baseUrl ?? '', fetch });
  return wrapCalls(client, (err) => {
    const mapped = toClientError(err);
    if (mapped === undefined) return err;
    opts.update?.observe(mapped);
    opts.onError?.(mapped);
    return mapped;
  });
}
