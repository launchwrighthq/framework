// The HTTP client of the console. Same origin, cookie auth, JSON. Each write repeats the CSRF
// cookie of `http` in its header (double submit). Each answer can carry the deployed release in
// `x-lw-release`; the client keeps the last one for the release toast.

export const RELEASE_HEADER = 'x-lw-release';

/** The CSRF cookie and header of `http` (double submit). */
export const CONSOLE_CSRF = { cookie: '__Host-lw_csrf', header: 'x-csrf-token' } as const;

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** The message of a thrown value. The browser bundle may not load the kernel, so this copies `messageOf`. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The value of cookie `name` in a `document.cookie` text, or undefined. */
export function cookieValue(text: string, name: string): string | undefined {
  for (const part of text.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** A refused call. `code` is the `error.code` of the body, for example `api.permission.denied`. */
export class ConsoleApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string[]> = {},
  ) {
    super(message);
    this.name = 'ConsoleApiError';
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
  idempotencyKey?: string;
}

export interface ConsoleClientOptions {
  /** The API origin and prefix. Default: same origin, `/v1/console`. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Called on 401: the session ended. `ConsoleApp` also listens through `client.onUnauthorized` and shows the signed-out screen at once. */
  onUnauthorized?: () => void;
  /** Headers on each call, for example the tenant the operator switched to. */
  headers?: () => Record<string, string>;
  /** The cookie text to read the CSRF token from. Default: `document.cookie`. */
  cookies?: () => string;
  /** The CSRF cookie and header. Default `CONSOLE_CSRF`. */
  csrf?: { cookie: string; header: string };
}

export interface ConsoleClient {
  request<T>(method: string, path: string, opts?: RequestOptions): Promise<T>;
  get<T>(path: string, query?: Query, signal?: AbortSignal): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  /** The last `x-lw-release` value, or null before the first answer that has one. */
  release(): string | null;
  /** Calls `listener` when an answer brings a release that differs from the one before. */
  onRelease(listener: (release: string) => void): () => void;
  /** Calls `listener` on each 401 answer of any call: the session ended. Returns the unsubscribe call. */
  onUnauthorized(listener: () => void): () => void;
}

function queryText(query: Query | undefined): string {
  if (query === undefined) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  const text = params.toString();
  return text ? `?${text}` : '';
}

async function refusal(res: Response): Promise<ConsoleApiError> {
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch (err) {
    return new ConsoleApiError(res.status, 'console.http.body', `HTTP ${res.status}: the answer is not JSON (${(err as Error).message})`);
  }
  const error = (body as { error?: unknown } | undefined)?.error;
  if (typeof error === 'object' && error !== null) {
    const e = error as { code?: unknown; message?: unknown; fields?: unknown };
    return new ConsoleApiError(
      res.status,
      typeof e.code === 'string' ? e.code : `http.${res.status}`,
      typeof e.message === 'string' ? e.message : `HTTP ${res.status}`,
      typeof e.fields === 'object' && e.fields !== null ? (e.fields as Record<string, string[]>) : {},
    );
  }
  return new ConsoleApiError(res.status, typeof error === 'string' ? error : `http.${res.status}`, `HTTP ${res.status}`);
}

export function createConsoleClient(opts: ConsoleClientOptions = {}): ConsoleClient {
  const base = opts.baseUrl ?? '/v1/console';
  const doFetch = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const listeners = new Set<(release: string) => void>();
  const unauthorized = new Set<() => void>();
  let release: string | null = null;
  const csrf = opts.csrf ?? CONSOLE_CSRF;
  const cookies = opts.cookies ?? (() => (typeof document === 'undefined' ? '' : document.cookie));

  const request = async <T,>(method: string, path: string, ro: RequestOptions = {}): Promise<T> => {
    const headers: Record<string, string> = { accept: 'application/json', ...(opts.headers?.() ?? {}) };
    if (UNSAFE.has(method.toUpperCase())) {
      const token = cookieValue(cookies(), csrf.cookie);
      if (token !== undefined && token !== '') headers[csrf.header] = token;
    }
    if (ro.body !== undefined) headers['content-type'] = 'application/json';
    if (ro.idempotencyKey) headers['idempotency-key'] = ro.idempotencyKey;
    const res = await doFetch(`${base}${path}${queryText(ro.query)}`, {
      method,
      headers,
      credentials: 'same-origin',
      ...(ro.body !== undefined ? { body: JSON.stringify(ro.body) } : {}),
      ...(ro.signal ? { signal: ro.signal } : {}),
    });
    const seen = res.headers.get(RELEASE_HEADER);
    if (seen && seen !== release) {
      const changed = release !== null;
      release = seen;
      if (changed) for (const l of [...listeners]) l(seen);
    }
    if (res.status === 401) {
      opts.onUnauthorized?.();
      for (const l of [...unauthorized]) l();
    }
    if (!res.ok) throw await refusal(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  };

  return {
    request,
    get: (path, query, signal) => request('GET', path, { ...(query ? { query } : {}), ...(signal ? { signal } : {}) }),
    post: (path, body) => request('POST', path, { body: body ?? {} }),
    put: (path, body) => request('PUT', path, { body: body ?? {} }),
    release: () => release,
    onRelease(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onUnauthorized(listener) {
      unauthorized.add(listener);
      return () => unauthorized.delete(listener);
    },
  };
}
