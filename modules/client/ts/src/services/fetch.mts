// The one `fetch` of client code: credentials, the CSRF header of `http`, and one error type.
import { type Clock, systemClock } from '@launchwrighthq/kernel/clock';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { UNSAFE_METHODS } from '@launchwrighthq/kernel/fetch';

/** The CSRF cookie and header of the `http` module (double-submit check). */
export const CSRF_COOKIE = '__Host-lw_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/** A fetch function in the shape the generated API client takes. */
export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** What kind of failure a client error is. Screens branch on this, not on the status. */
export type ClientErrorKind = 'network' | 'auth' | 'forbidden' | 'not_found' | 'conflict' | 'invalid' | 'rate_limited' | 'server' | 'unknown';

/** The kind of an HTTP status. */
export function kindOf(status: number): ClientErrorKind {
  if (status === 0) return 'network';
  if (status === 401) return 'auth';
  if (status === 403) return 'forbidden';
  if (status === 404 || status === 410) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 400 || status === 422) return 'invalid';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server';
  return 'unknown';
}

/**
 * A failed call of client code. `status` is 0 when no response came. `code` is the error code of
 * the response body (`{ error: { code, message } }`), else `client.network` or `http.error`.
 */
export class ClientApiError extends LaunchwrightError {
  readonly status: number;
  readonly kind: ClientErrorKind;
  readonly body: unknown;
  /** Seconds from the `Retry-After` header of the response, or null. The ui toast presets read it. */
  readonly retryAfter: number | null;

  constructor(status: number, code: string, message: string, opts: { body?: unknown; cause?: unknown; context?: Record<string, unknown>; retryAfter?: number | null } = {}) {
    super(code, message, { cause: opts.cause, context: { status, ...opts.context } });
    this.status = status;
    this.kind = kindOf(status);
    this.body = opts.body;
    this.retryAfter = opts.retryAfter ?? null;
  }
}

/** The seconds of a `Retry-After` header in seconds form, or null for none or a date form. */
export function retryAfterSeconds(header: string | null): number | null {
  if (header === null || !/^\d+$/.test(header.trim())) return null;
  return Number(header.trim());
}

/**
 * The client error of `err`. An error with a numeric `status` and a string `code` (the generated
 * `ApiClientError`) becomes a `ClientApiError` with it as the cause. Any other error gives undefined.
 */
export function toClientError(err: unknown): ClientApiError | undefined {
  if (err instanceof ClientApiError) return err;
  const e = err as { status?: unknown; code?: unknown; message?: unknown; body?: unknown } | null;
  if (typeof e !== 'object' || e === null || typeof e.status !== 'number' || typeof e.code !== 'string') return undefined;
  return new ClientApiError(e.status, e.code, typeof e.message === 'string' ? e.message : `HTTP ${e.status}`, { body: e.body, cause: err });
}

/** The client error of a response that is not ok. It reads the body. */
export async function responseError(res: Response, url: string): Promise<ClientApiError> {
  const type = res.headers.get('content-type') ?? '';
  const retryAfter = retryAfterSeconds(res.headers.get('retry-after'));
  let body: unknown;
  try {
    body = type.includes('json') ? await res.json() : await res.text();
  } catch (cause) {
    return new ClientApiError(res.status, 'http.error', `${url} answered ${res.status} with a body that cannot be read`, { cause, retryAfter });
  }
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return new ClientApiError(
    res.status,
    typeof error?.code === 'string' ? error.code : 'http.error',
    typeof error?.message === 'string' ? error.message : `${url} answered ${res.status}`,
    { body, retryAfter },
  );
}

/** The value of cookie `name` in a `Cookie` header or in `document.cookie`. */
export function readCookie(text: string, name: string): string | undefined {
  for (const part of text.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return undefined;
}

export interface ClientFetchOptions {
  /** The fetch to wrap. Default: the global fetch. */
  fetch?: FetchFn;
  /** Default `include`, so the session cookie goes with each call. */
  credentials?: RequestCredentials;
  /** The cookie text for the CSRF token. Default: `document.cookie` in a browser, else none. */
  cookies?: () => string;
  csrfCookie?: string;
  csrfHeader?: string;
  /** Headers for each call. A header of the call wins. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** Sees each response, for example to read `x-lw-release`. */
  onResponse?: (res: Response) => void;
  /**
   * A call with no response after this many milliseconds is aborted and rejects with
   * `ClientApiError` status 0, code `client.timeout`. Default: no limit.
   */
  timeoutMs?: number;
  /**
   * Identical GET calls (same URL and headers) that run at the same time share one request. Each
   * caller gets its own copy of the response. Default false.
   */
  singleFlight?: boolean;
  /** The clock of the timeout. Default: the system clock. */
  clock?: Clock;
}

function documentCookies(): string {
  return typeof document === 'undefined' ? '' : document.cookie;
}

function isAbort(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === 'AbortError';
}

/**
 * A fetch that sends credentials, repeats the CSRF cookie in `x-csrf-token` on POST, PUT, PATCH
 * and DELETE, and adds the shared headers. A fetch that fails before a response throws
 * `ClientApiError` with status 0 and code `client.network`. An abort stays an abort. With
 * `timeoutMs`, a call with no response in time rejects with code `client.timeout`. With
 * `singleFlight`, identical GET calls at the same time share one request.
 */
export function createClientFetch(opts: ClientFetchOptions = {}): FetchFn {
  const base: FetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
  const cookies = opts.cookies ?? documentCookies;
  const csrfCookie = opts.csrfCookie ?? CSRF_COOKIE;
  const csrfHeader = opts.csrfHeader ?? CSRF_HEADER;
  const clock = opts.clock ?? systemClock;
  const inFlight = new Map<string, Promise<Response>>();

  const send = async (url: string, init: RequestInit & { method: string }): Promise<Response> => {
    const ms = opts.timeoutMs;
    if (ms === undefined) return base(url, init);
    const ctrl = new AbortController();
    const outer = init.signal ?? undefined;
    const follow = (): void => ctrl.abort(outer?.reason);
    if (outer?.aborted === true) follow();
    else outer?.addEventListener('abort', follow, { once: true });
    const stop = new AbortController();
    const timedOut = new ClientApiError(0, 'client.timeout', `${init.method} ${url} had no response after ${ms} ms`, { context: { url, method: init.method, timeoutMs: ms } });
    let fired = false;
    const timeout = clock.sleep(ms, stop.signal).then(() => {
      fired = true;
      ctrl.abort(new DOMException(`no response after ${ms} ms`, 'TimeoutError'));
      throw timedOut;
    });
    // After the call settles, `stop` ends the sleep: that AbortError and the timeout error are
    // expected here. Any other rejection goes on as an unhandled rejection.
    timeout.catch((err: unknown) => {
      if (stop.signal.aborted || err === timedOut) return;
      throw err;
    });
    try {
      return await Promise.race([base(url, { ...init, signal: ctrl.signal }), timeout]);
    } catch (err) {
      throw fired ? timedOut : err;
    } finally {
      stop.abort();
      outer?.removeEventListener('abort', follow);
    }
  };

  const call = async (url: string, init: RequestInit & { method: string }): Promise<Response> => {
    let res: Response;
    try {
      res = await send(url, init);
    } catch (cause) {
      if (cause instanceof ClientApiError || isAbort(cause)) throw cause;
      throw new ClientApiError(0, 'client.network', `${init.method} ${url} failed before a response`, { cause, context: { url, method: init.method } });
    }
    opts.onResponse?.(res);
    return res;
  };

  return async (url, init) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(opts.headers === undefined ? {} : await opts.headers());
    new Headers(init.headers).forEach((value, name) => headers.set(name, value));
    if (UNSAFE_METHODS.has(method) && !headers.has(csrfHeader)) {
      const token = readCookie(cookies(), csrfCookie);
      if (token !== undefined && token !== '') headers.set(csrfHeader, token);
    }
    const request = { ...init, method, headers, credentials: opts.credentials ?? 'include' } as RequestInit & { method: string };
    if (opts.singleFlight !== true || method !== 'GET' || init.signal != null) return call(url, request);
    const key = `${url}\n${[...headers.entries()].map(([k, v]) => `${k}:${v}`).join('\n')}`;
    let shared = inFlight.get(key);
    if (shared === undefined) {
      shared = call(url, request);
      inFlight.set(key, shared);
      const forget = (): void => {
        inFlight.delete(key);
      };
      shared.then(forget, forget);
    }
    return (await shared).clone();
  };
}
