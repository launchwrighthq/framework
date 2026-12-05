// The HTTP calls of the real payment drivers. One timeout per call. An error names the driver,
// the operation and the status, and never the URL (a Telegram URL holds the bot token) or a key.
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { isRedirect } from '@launchwrighthq/kernel/fetch';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** What every real driver takes besides its config. Tests pass a recorded `fetch` and a fixed clock. */
export interface DriverDeps {
  fetch?: FetchFn;
  /** The time source. Default: `systemClock`. `PaymentManager` binds `CLOCK`. */
  clock?: Clock;
}

export interface ProviderRequest {
  driver: string;
  /** A short name of the call, for example `checkout.create`. */
  operation: string;
  method: 'GET' | 'POST' | 'DELETE' | 'PATCH';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_DETAIL = 300;

/** The error name, or the code of its cause. A fetch error message can quote the URL, so it is not used. */
function reasonOf(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { cause?: { code?: unknown } }).cause?.code;
    return typeof code === 'string' ? code : error.name;
  }
  return 'unknown error';
}

/** The provider's own words for a refusal, bounded. The answer never holds our key. */
function detailOf(body: unknown): string {
  if (typeof body !== 'object' || body === null) return '';
  const b = body as Record<string, any>;
  const words = [b.error?.code, b.error?.message, b.errorCode, b.message, b.description].filter((w): w is string => typeof w === 'string' && w !== '');
  const text = words.join(': ');
  return text.length <= MAX_DETAIL ? text : `${text.slice(0, MAX_DETAIL - 3)}...`;
}

/**
 * Sends one request and parses the JSON answer. Throws `payments.provider.request` when no answer
 * came, `payments.provider.redirect` for a 3xx (never followed, so a key in a header stays with
 * the provider), `payments.provider.status` for another status that is not 2xx, and
 * `payments.provider.answer` for an answer that is not JSON.
 */
export async function requestJson<T = any>(fetchFn: FetchFn, req: ProviderRequest): Promise<T> {
  const where = `${req.driver} ${req.operation}`;
  let res: Response;
  let text: string;
  try {
    res = await fetchFn(req.url, {
      method: req.method,
      headers: { accept: 'application/json', ...req.headers },
      ...(req.body !== undefined ? { body: req.body } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(req.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    text = await res.text();
  } catch (cause) {
    throw new LaunchwrightError('payments.provider.request', `${where}: the request failed (${reasonOf(cause)}).`, {
      cause,
      context: { driver: req.driver, operation: req.operation },
    });
  }
  if (isRedirect(res)) {
    throw new LaunchwrightError('payments.provider.redirect', `${where}: HTTP ${res.status} redirect, which is not followed.`, {
      context: { driver: req.driver, operation: req.operation, status: res.status },
    });
  }
  let body: unknown;
  try {
    body = text.trim() === '' ? {} : JSON.parse(text);
  } catch (cause) {
    if (!res.ok) {
      throw new LaunchwrightError('payments.provider.status', `${where}: HTTP ${res.status}.`, { cause, context: { driver: req.driver, operation: req.operation, status: res.status } });
    }
    throw new LaunchwrightError('payments.provider.answer', `${where}: the answer is not JSON.`, { cause, context: { driver: req.driver, operation: req.operation } });
  }
  if (!res.ok) {
    const detail = detailOf(body);
    throw new LaunchwrightError('payments.provider.status', `${where}: HTTP ${res.status}${detail ? ` ${detail}` : ''}.`, {
      context: { driver: req.driver, operation: req.operation, status: res.status },
    });
  }
  return body as T;
}

/** Throws `payments.provider.answer` when `ok` is false. */
export function expectAnswer(ok: boolean, driver: string, operation: string, what: string): asserts ok {
  if (!ok) throw new LaunchwrightError('payments.provider.answer', `${driver} ${operation}: the answer has no ${what}.`, { context: { driver, operation } });
}

/** `application/x-www-form-urlencoded` with bracket keys, as Stripe reads it: `{ a: { b: 1 } }` is `a[b]=1`. */
export function formEncode(value: Record<string, unknown>): string {
  const params = new URLSearchParams();
  const add = (prefix: string, v: unknown): void => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) {
      v.forEach((item, i) => add(`${prefix}[${i}]`, item));
    } else if (typeof v === 'object') {
      for (const [k, item] of Object.entries(v as Record<string, unknown>)) add(prefix === '' ? k : `${prefix}[${k}]`, item);
    } else {
      params.append(prefix, String(v));
    }
  };
  add('', value);
  return params.toString();
}
