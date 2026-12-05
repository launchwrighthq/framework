import { LaunchwrightError } from '@launchwrighthq/kernel';
import { isRedirect } from '@launchwrighthq/kernel/fetch';

/** The fetch that HTTP drivers use. Tests pass a stub that answers from recorded fixtures. */
export type Fetch = typeof fetch;

export interface HttpCall {
  /** The driver name, for the error message. */
  driver: string;
  /** The error code prefix. */
  area: 'mail.transport';
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: RequestInit['body'];
  timeoutMs: number;
}

export interface HttpAnswer {
  status: number;
  /** The parsed JSON body, or undefined when the body is not JSON. */
  json: unknown;
}

const CODE = /^[a-z0-9_.-]{1,64}$/i;

/**
 * The error code of a provider answer, or `unknown`. Only a short code goes into a message, so free
 * text of a body (which can hold an address or a key) never reaches a log.
 */
export function errorCode(body: unknown): string {
  if (typeof body !== 'object' || body === null) return 'unknown';
  const b = body as { error?: unknown; name?: unknown; code?: unknown };
  const nested = typeof b.error === 'object' && b.error !== null ? (b.error as { code?: unknown }).code : undefined;
  for (const candidate of [nested, b.error, b.code, b.name]) {
    if (typeof candidate === 'string' && CODE.test(candidate)) return candidate;
  }
  return 'unknown';
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch (cause) {
    throw new LaunchwrightError('mail.http.url', `Not a URL: ${url}`, { cause });
  }
}

/**
 * Sends one request. A missing answer throws `<area>.unreachable`; a 3xx (never followed, so a key
 * in a header reaches no other host) and a status of 400 or more (except the statuses in
 * `accept`) throw `<area>.rejected`. Both carry `context.retryable`.
 */
export async function request(fetchFn: Fetch, call: HttpCall, accept: number[] = []): Promise<HttpAnswer> {
  const path = pathOf(call.url);
  let res: Response;
  let text: string;
  try {
    res = await fetchFn(call.url, {
      method: call.method,
      ...(call.headers ? { headers: call.headers } : {}),
      ...(call.body !== undefined ? { body: call.body } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(call.timeoutMs),
    });
    text = await res.text();
  } catch (cause) {
    const reason = (cause as Error)?.name === 'TimeoutError' ? `no answer in ${call.timeoutMs} ms` : 'no answer';
    throw new LaunchwrightError(`${call.area}.unreachable`, `${call.driver} ${call.method} ${path}: ${reason}`, {
      cause,
      context: { driver: call.driver, method: call.method, path, status: 0, retryable: true },
    });
  }
  if (isRedirect(res)) {
    throw new LaunchwrightError(`${call.area}.rejected`, `${call.driver} ${call.method} ${path}: HTTP ${res.status} redirect, which is not followed`, {
      context: { driver: call.driver, method: call.method, path, status: res.status, code: 'redirect', retryable: false },
    });
  }
  let json: unknown;
  if (text !== '') {
    try {
      json = JSON.parse(text);
    } catch (cause) {
      if (res.ok && !accept.includes(res.status)) {
        throw new LaunchwrightError(`${call.area}.rejected`, `${call.driver} ${call.method} ${path}: the answer is not JSON`, {
          cause,
          context: { driver: call.driver, method: call.method, path, status: res.status, retryable: false },
        });
      }
    }
  }
  if (res.status >= 400 && !accept.includes(res.status)) {
    const code = errorCode(json);
    throw new LaunchwrightError(`${call.area}.rejected`, `${call.driver} ${call.method} ${path}: HTTP ${res.status} ${code}`, {
      context: {
        driver: call.driver,
        method: call.method,
        path,
        status: res.status,
        code,
        retryable: res.status === 429 || res.status >= 500,
      },
    });
  }
  return { status: res.status, json };
}

/** Throws `<area>.rejected` for an answer whose shape the driver does not know. */
export function badShape(area: string, driver: string, what: string): never {
  throw new LaunchwrightError(`${area}.rejected`, `${driver}: ${what} has an unknown shape`, {
    context: { driver, retryable: false },
  });
}
