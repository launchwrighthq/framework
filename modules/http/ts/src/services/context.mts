import { type Container, LaunchwrightError, type Logger, errorCode, type Token } from '@launchwrighthq/kernel';
import type { RouteEntry } from './routes.mts';

/** The account or key that sends a request. The `auth` module sets it. */
export interface Actor {
  readonly id: string;
  readonly [key: string]: unknown;
}

/**
 * The facts of one request. `buildHonoApp` makes one per request and binds it as `REQUEST` in the
 * request scope. Middleware can change `req`, `locale`, `actor` and `ip`.
 */
export interface RequestContext {
  /** The web standard request. `bodyLimit` replaces it with a request whose body has a limit. */
  req: Request;
  readonly url: URL;
  /** The path parameters of the matched route, decoded. */
  params: Record<string, string>;
  /** The query parameters. The last value of a repeated name wins. */
  readonly query: Record<string, string>;
  locale: string;
  actor?: Actor;
  /** The client address that `clientIp` found. */
  ip?: string;
  /**
   * The host that the browser asked for, with the port when it has one. `buildHonoApp` sets the
   * host of the URL. With `http.forwardedHost`, `clientIp` replaces it with `X-Forwarded-Host`
   * when a trusted proxy or a valid origin secret sent the request.
   */
  host?: string;
  /** The address of the peer that opened the connection, when the runtime tells it. */
  readonly remoteAddr?: string;
  /** The raw request target (path and query) before URL parsing, when the runtime tells it (Node). */
  readonly target?: string;
  /** The env that the runtime entry gives, such as the bindings of a Cloudflare Worker. */
  readonly env?: Readonly<Record<string, unknown>>;
  /** The request scope. It is disposed after the response. */
  readonly container: Container;
  /** The matched route. It is undefined when no route matches. */
  readonly route?: RouteEntry;
  /** Values that a middleware gives to later middleware and to the handler. */
  readonly vars: Map<string, unknown>;
  /** Aborts when the route `timeout` passes, so a handler can stop work whose answer is already a 504. */
  signal?: AbortSignal;
  /** `container.get(t)`. */
  get<T>(t: Token<T>): T;
}

/**
 * What a handler gets. `input` is the query, the JSON or form body and the path parameters in one
 * object. `body` is the parsed JSON or form body alone, or undefined when the request has none.
 */
export interface HandlerArgs<I = unknown> {
  ctx: RequestContext;
  input: I;
  body?: unknown;
}

/** A handler function. */
export type HandlerFn = (args: HandlerArgs<any>) => unknown;

/**
 * A handler object: a `handle` function plus any metadata, such as an `api` endpoint with its
 * summary, input and output schemas. The route table keeps the object, so other modules read the metadata.
 * With `body: 'raw'` on the object, the server parses no body, as with the route option `body: 'raw'`.
 * With `upload` beside it, the origin check of the route takes a body that is not JSON.
 */
export interface HandlerObject {
  handle(args: HandlerArgs<any>): unknown;
}

/**
 * A route handler. The return value becomes the response: a `Response` as it is, `undefined` or
 * `null` as 204, a string as text, any other value as JSON.
 */
export type Handler = HandlerFn | HandlerObject;

/**
 * An error with an HTTP status. The response body is `{ error: { code, message, ...fields } }`.
 * `fields` holds more facts for the caller, for example `{ retryAfter: 30 }` or the invalid input
 * fields. A field never replaces `code` or `message`.
 */
export class HttpError extends LaunchwrightError {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly fields: Readonly<Record<string, unknown>>;

  constructor(
    status: number,
    code: string,
    message: string,
    opts?: { cause?: unknown; context?: Record<string, unknown>; headers?: Record<string, string>; fields?: Record<string, unknown> },
  ) {
    super(code, message, opts);
    this.status = status;
    this.headers = opts?.headers ?? {};
    this.fields = opts?.fields ?? {};
  }
}

/** The facts of an error answer. `HTTP_ERROR_BODY` gets them to shape the body. */
export interface ErrorFacts {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

/**
 * Shapes the body of an error answer, for example the error body of an API route group. It gets
 * the facts and the request, and returns the JSON body, or undefined for the default body. The
 * status and the headers of the answer stay. The `api` module binds it as `HTTP_ERROR_BODY`.
 */
export type ErrorBodyShaper = (error: ErrorFacts, ctx: RequestContext) => unknown;

/** A JSON error response: `{ error: { code, message, ...fields } }`. */
export function errorBody(status: number, code: string, message: string, headers: Record<string, string> = {}, fields: Readonly<Record<string, unknown>> = {}): Response {
  const extra = Object.fromEntries(Object.entries(fields).filter(([name]) => name !== 'code' && name !== 'message'));
  return Response.json({ error: { code, message, ...extra } }, { status, headers });
}

/**
 * The facts of an error answer in the default body `{ error: { code, message, ...fields } }`, or
 * undefined for any other response. It reads a clone, so the response stays readable. It reads
 * the body and not the response object, so a middleware that copies the response keeps the facts.
 */
export async function errorFactsOf(res: Response): Promise<ErrorFacts | undefined> {
  if (res.status < 400 || !(res.headers.get('content-type') ?? '').startsWith('application/json')) return undefined;
  let body: unknown;
  try {
    body = await res.clone().json();
  } catch (err) {
    if (err instanceof SyntaxError) return undefined;
    throw err;
  }
  const error = (body as { error?: unknown } | null)?.error;
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, message, ...fields } = error as Record<string, unknown>;
  if (typeof code !== 'string' || typeof message !== 'string') return undefined;
  return { status: res.status, code, message, fields };
}

/**
 * The response with the body that `shape` gives for an error answer in the default body. The
 * status and the headers stay. Any other response, or a shaper that gives undefined, keeps its body.
 */
export async function shapeError(res: Response, ctx: RequestContext, shape: ErrorBodyShaper): Promise<Response> {
  const facts = await errorFactsOf(res);
  if (facts === undefined) return res;
  const body = shape(facts, ctx);
  if (body === undefined) return res;
  const headers = new Headers(res.headers);
  headers.set('content-type', 'application/json');
  headers.delete('content-length');
  return new Response(JSON.stringify(body), { status: res.status, statusText: res.statusText, headers });
}

/**
 * The `ctx.vars` key of the headers that the error answer of a thrown error carries, such as the
 * CORS grant. A middleware sets it before it calls `next()`.
 */
export const ERROR_HEADERS = 'http.error.headers';

/** Turns a thrown value into a response. An error that is not an `HttpError` gives 500 and one log line. */
export function errorResponse(err: unknown, log: Logger, ctx?: RequestContext): Response {
  if (err instanceof HttpError) return errorBody(err.status, err.code, err.message, err.headers, err.fields);
  log.error('http.request.failed', {
    code: err instanceof LaunchwrightError ? err.code : 'http.internal',
    error: errorCode(err),
    method: ctx?.req.method,
    path: ctx?.route?.path ?? 'unmatched',
  });
  return errorBody(500, 'http.internal', 'Internal server error');
}

/** Turns a handler return value into a response. */
export function toResponse(value: unknown): Response {
  if (value instanceof Response) return value;
  if (value === undefined || value === null) return new Response(null, { status: 204 });
  if (typeof value === 'string') return new Response(value, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  return Response.json(value);
}

/** A copy of the response with more headers. The headers of the original can be immutable. */
export function withHeaders(res: Response, headers: Record<string, string>): Response {
  const copy = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
  for (const [name, value] of Object.entries(headers)) copy.headers.set(name, value);
  return copy;
}

/** Calls a handler function or a handler object. */
export function callHandler(h: Handler, args: HandlerArgs): unknown {
  return typeof h === 'function' ? h(args) : h.handle(args);
}

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * The parsed JSON or form body of the request, or undefined when the request has none. The body
 * is read from a clone, so `ctx.req` stays readable.
 */
export async function readBody(ctx: RequestContext): Promise<unknown> {
  if (!BODY_METHODS.has(ctx.req.method) || ctx.req.body === null) return undefined;
  const type = (ctx.req.headers.get('content-type') ?? '').toLowerCase();
  if (type.startsWith('application/json') || /^application\/[a-z0-9.+-]+\+json/.test(type)) {
    const text = await ctx.req.clone().text();
    if (text.trim() === '') return undefined;
    try {
      return JSON.parse(text);
    } catch (cause) {
      throw new HttpError(400, 'http.body.invalid', 'The request body is not valid JSON', { cause });
    }
  }
  if (type.startsWith('application/x-www-form-urlencoded')) return singleValues(new URLSearchParams(await ctx.req.clone().text()), 'body');
  return undefined;
}

type InputSource = 'query' | 'body' | 'path';

/**
 * The fields of `params`, one value per name. A name repeated with two values throws 400
 * `http.input.conflict`, because a proxy that reads the first value and a handler that reads the
 * last would act on two inputs. The message holds no value.
 */
function singleValues(params: URLSearchParams, source: InputSource): Record<string, string> {
  for (const key of new Set(params.keys())) {
    if (new Set(params.getAll(key)).size < 2) continue;
    throw new HttpError(400, 'http.input.conflict', `The input key ${JSON.stringify(key)} has two values in the ${source}.`, { fields: { key, sources: [source, source] } });
  }
  return Object.fromEntries(params);
}

/** A body value equals a query or path string when it is a string, a number or a boolean with that `String()` form. */
function sameInputValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'object' || typeof b === 'object') return false;
  return String(a) === String(b);
}

/** Throws 400 `http.input.conflict` when two sources hold `key` with two values. The message holds no value. */
function refuseConflicts(sources: ReadonlyArray<readonly [InputSource, Record<string, unknown>]>): void {
  for (let i = 0; i < sources.length; i += 1) {
    const [first, a] = sources[i]!;
    for (let j = i + 1; j < sources.length; j += 1) {
      const [second, b] = sources[j]!;
      for (const key of Object.keys(a)) {
        if (!Object.hasOwn(b, key) || sameInputValue(a[key], b[key])) continue;
        throw new HttpError(400, 'http.input.conflict', `The input key ${JSON.stringify(key)} has two values: one in the ${first} and one in the ${second}.`, {
          fields: { key, sources: [first, second] },
        });
      }
    }
  }
}

/**
 * The handler input from the query, `body` (see `readBody`) and the path parameters. One key in
 * two sources with two values, or a query name repeated with two values, throws 400
 * `http.input.conflict`. A JSON body that is not an object is the input as it is, and no compare
 * runs.
 */
export function mergeInput(ctx: RequestContext, body: unknown): unknown {
  singleValues(ctx.url.searchParams, 'query');
  if (body !== undefined && (typeof body !== 'object' || body === null || Array.isArray(body))) return body;
  const fields = (body ?? {}) as Record<string, unknown>;
  refuseConflicts([
    ['query', ctx.query],
    ['body', fields],
    ['path', ctx.params],
  ]);
  return { ...ctx.query, ...fields, ...ctx.params };
}
