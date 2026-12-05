import { type Clock, LaunchwrightError, systemClock, type z } from '@launchwrighthq/kernel';
import { providerRequest, statusSuffix } from '@launchwrighthq/kernel/fetch';

/** The part of `fetch` that the drivers use. Tests pass a fetch that replays recorded fixtures. */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; redirect?: 'manual'; signal?: AbortSignal },
) => Promise<Response>;

/** Options that a supplier driver takes besides its config. */
export interface HttpOptions {
  fetch?: FetchLike;
  /** The clock. Tests fix it, so a month-to-date window is stable. */
  now?: () => Date;
}

/** The default fetch: the global one, with redirects not followed, so a key in a header or the URL never reaches another host. */
export const globalFetch: FetchLike = (url, init) => fetch(url, { ...init, redirect: 'manual' });

/** The error area: `ops.status.*` for a probe, `ops.cost.*` for a cost source. */
export type Area = 'status' | 'cost';

export interface JsonRequest {
  method?: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

/** The suffixes that ops keeps from the kernel `statusSuffix`. Every other status is `http`. */
const KEPT: ReadonlySet<string> = new Set(['auth', 'billing', 'unavailable']);

function classify(status: number): string {
  const suffix = statusSuffix(status);
  return KEPT.has(suffix) ? suffix : 'http';
}

/** A clock that reads `now`, for the HTTP date of a `Retry-After`. */
function clockAt(now: Date | undefined): Clock {
  return now === undefined ? systemClock : { ...systemClock, now: () => now.getTime(), date: () => now };
}

/**
 * Sends one request through the kernel `providerRequest` and returns the status and the parsed
 * JSON body. A redirect is never followed.
 *
 * Errors are LaunchwrightError with these codes, where `<area>` is `status` or `cost`:
 * - `ops.<area>.auth`: the supplier answered 401 or 403;
 * - `ops.<area>.billing`: the supplier answered 402;
 * - `ops.<area>.unavailable`: no answer, or 408, 425, 429 or 5xx (`context.retryAfterMs` when sent);
 * - `ops.<area>.http`: any other status outside 2xx, a redirect included;
 * - `ops.<area>.read`: the body is not JSON.
 * A status in `allow` returns instead of throwing. A message holds the supplier, the host and the
 * status. It never holds the URL, a header or the body, so a credential cannot leak into a log.
 */
export async function requestJson(
  fetchFn: FetchLike,
  area: Area,
  supplier: string,
  req: JsonRequest,
  opts: { allow?: number[]; now?: Date } = {},
): Promise<{ status: number; body: unknown }> {
  const res = await providerRequest(fetchFn, { area: `ops.${area}`, supplier, req, classify, clock: clockAt(opts.now), ...(opts.allow ? { allow: opts.allow } : {}) });
  return { status: res.status, body: res.body };
}

/**
 * Sends one request and returns the status and the body as text, for a supplier that answers XML.
 * The status rules and the error codes are those of requestJson, without `ops.<area>.read`.
 */
export async function requestText(
  fetchFn: FetchLike,
  area: Area,
  supplier: string,
  req: JsonRequest,
  opts: { allow?: number[]; now?: Date; accept?: string } = {},
): Promise<{ status: number; text: string }> {
  const res = await providerRequest(fetchFn, {
    area: `ops.${area}`,
    supplier,
    req,
    classify,
    expect: 'text',
    clock: clockAt(opts.now),
    ...(opts.allow ? { allow: opts.allow } : {}),
    ...(opts.accept ? { accept: opts.accept } : {}),
  });
  return { status: res.status, text: res.body as string };
}

/** The outcome of a second request whose failure must not hide the first reading. */
export type Secondary<T> = { kind: 'ok'; value: T } | { kind: 'forbidden' } | { kind: 'failed'; why: string };

/**
 * Runs a second request after the credential passed. A 403 or 404 is `forbidden`: the credential
 * works and lacks a permission. Any other `ops.<area>.*` error is `failed` with its message. An
 * error that is not a supplier error goes up.
 */
export async function secondary<T>(area: Area, read: () => Promise<T>): Promise<Secondary<T>> {
  try {
    return { kind: 'ok', value: await read() };
  } catch (err) {
    if (!(err instanceof LaunchwrightError) || !err.code.startsWith(`ops.${area}.`)) throw err;
    const status = err.context.status;
    if (status === 403 || status === 404) return { kind: 'forbidden' };
    return { kind: 'failed', why: err.message };
  }
}

/**
 * Parses a supplier body with a zod schema. A body that does not match throws `ops.<area>.read`
 * that names the supplier and what it read. The message holds no value from the body.
 */
export function readBody<T>(schema: z.ZodType<T>, body: unknown, area: Area, supplier: string, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.map(String).join('.') || '(root)';
    throw new LaunchwrightError(`ops.${area}.read`, `${supplier}: unreadable ${what} body (at ${path})`, {
      cause: parsed.error,
      context: { supplier, field: path },
    });
  }
  return parsed.data;
}

/** HTTP basic credentials, built in a header so the secret never sits in a URL. */
export function basicAuth(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}
