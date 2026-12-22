// The HTTP client of the console. Same origin, cookie auth, JSON, and a file answer on request
// (`as: 'file'`). Each write repeats the CSRF cookie of `http` in its header (double submit). Each
// answer can carry the deployed release in `x-lw-release`; the client keeps the last one for the
// release toast.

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

/** The parts of a refusal body that have their own field in `ConsoleApiError`. */
const NAMED_FACTS: ReadonlySet<string> = new Set(['code', 'message', 'fields']);

/** A refused call. `code` is the `error.code` of the body, for example `api.permission.denied`. */
export class ConsoleApiError extends Error {
  /** The other facts of the refusal, for example `{ seconds: 720 }` of a wait. */
  facts: Readonly<Record<string, unknown>> = {};

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string[]> = {},
    /** The path of the refused call with no query, for example `/v1/console/users`. */
    readonly path?: string,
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
  /** `file`: the answer is a `ConsoleFile`, not parsed JSON, for example a CSV export. Default `json`. */
  as?: 'json' | 'file';
}

/** A file answer of `request` with `as: 'file'`. */
export interface ConsoleFile {
  /** The file name of the `content-disposition` header, or null without one. */
  name: string | null;
  /** The `content-type` header. Default `application/octet-stream`. */
  type: string;
  /** The body. `await file.blob.text()` reads a text file. */
  blob: Blob;
}

/** The file name of a `content-disposition` value: `filename*` (RFC 5987) first, then `filename`. */
function dispositionName(header: string | null): string | null {
  if (header === null) return null;
  const extended = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(header);
  if (extended?.[1] !== undefined) {
    try {
      return decodeURIComponent(extended[1].trim());
    } catch (err) {
      throw new ConsoleApiError(0, 'console.http.disposition', `the file name of the answer is not valid: ${errorText(err)}`);
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(header);
  const name = (plain?.[1] ?? plain?.[2])?.trim();
  return name === undefined || name === '' ? null : name;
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

async function refusal(res: Response, path: string): Promise<ConsoleApiError> {
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch (err) {
    return new ConsoleApiError(res.status, 'console.http.body', `HTTP ${res.status}: the answer is not JSON (${errorText(err)})`, {}, path);
  }
  const error = (body as { error?: unknown } | undefined)?.error;
  if (typeof error === 'object' && error !== null) {
    const e = error as { code?: unknown; message?: unknown; fields?: unknown };
    const refused = new ConsoleApiError(
      res.status,
      typeof e.code === 'string' ? e.code : `http.${res.status}`,
      typeof e.message === 'string' ? e.message : `HTTP ${res.status}`,
      typeof e.fields === 'object' && e.fields !== null ? (e.fields as Record<string, string[]>) : {},
      path,
    );
    refused.facts = Object.fromEntries(Object.entries(error).filter(([name]) => !NAMED_FACTS.has(name)));
    return refused;
  }
  return new ConsoleApiError(res.status, typeof error === 'string' ? error : `http.${res.status}`, `HTTP ${res.status}`, {}, path);
}

async function fileOf(res: Response): Promise<ConsoleFile> {
  return {
    name: dispositionName(res.headers.get('content-disposition')),
    type: res.headers.get('content-type') ?? 'application/octet-stream',
    blob: await res.blob(),
  };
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
    const headers: Record<string, string> = { accept: ro.as === 'file' ? '*/*' : 'application/json', ...(opts.headers?.() ?? {}) };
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
    if (!res.ok) throw await refusal(res, `${base}${path}`);
    if (ro.as === 'file') return (await fileOf(res)) as T;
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
