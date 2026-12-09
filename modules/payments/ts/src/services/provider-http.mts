// The HTTP calls of the real payment drivers. One timeout per call. An error names the driver,
// the operation and the status, and never the URL (a Telegram URL holds the bot token) or a key.
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { providerRequest, type ProviderResponse } from '@launchwrighthq/kernel/fetch';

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
  /** Reads the headers of each answer, also of a 4xx or 5xx one. */
  onHeaders?: (headers: Headers) => void;
}

/** The timeout of a request that names none. Each built-in driver passes its own key `timeoutMs`. */
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_DETAIL = 300;
const MAX_TRACE = 120;
/** The 4xx and 5xx statuses. `providerRequest` returns them, so a refusal keeps the provider's own words. */
const REFUSALS: readonly number[] = Array.from({ length: 200 }, (_, i) => 400 + i);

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

/** The error code and the request id of a refusal body, bounded, for the error context. */
function traceOf(body: unknown): { errorCode?: string; requestId?: string } {
  if (typeof body !== 'object' || body === null) return {};
  const b = body as Record<string, unknown>;
  const kept = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= MAX_TRACE;
  return { ...(kept(b.errorCode) ? { errorCode: b.errorCode } : {}), ...(kept(b.requestId) ? { requestId: b.requestId } : {}) };
}

/**
 * One call through `providerRequest`, which follows no redirect. Throws `payments.provider.request`
 * when no answer came and `payments.provider.redirect` for a 3xx, so a key in a header stays with
 * the provider. A 4xx or 5xx answer returns.
 */
async function send(fetchFn: FetchFn, req: ProviderRequest): Promise<ProviderResponse> {
  const where = `${req.driver} ${req.operation}`;
  const context = { driver: req.driver, operation: req.operation };
  try {
    return await providerRequest(fetchFn, {
      area: 'payments.provider',
      supplier: req.driver,
      what: req.operation,
      req: { method: req.method, url: req.url, ...(req.headers ? { headers: req.headers } : {}), ...(req.body !== undefined ? { body: req.body } : {}) },
      allow: REFUSALS,
      expect: 'text',
      timeoutMs: req.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      classify: () => 'redirect',
    });
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code === 'payments.provider.redirect') {
      const status = cause.context.status;
      throw new LaunchwrightError('payments.provider.redirect', `${where}: HTTP ${String(status)} redirect, which is not followed.`, { cause, context: { ...context, status } });
    }
    const reason = reasonOf(cause instanceof LaunchwrightError && cause.cause !== undefined ? cause.cause : cause);
    throw new LaunchwrightError('payments.provider.request', `${where}: the request failed (${reason}).`, { cause, context });
  }
}

/**
 * Sends one request and parses the JSON answer. Throws `payments.provider.request` when no answer
 * came, `payments.provider.redirect` for a 3xx (never followed, so a key in a header stays with
 * the provider), `payments.provider.status` for another status that is not 2xx, and
 * `payments.provider.answer` for an answer that is not JSON. The context of a status error holds
 * `errorCode` and `requestId` when the refusal body has them.
 */
export async function requestJson<T = any>(fetchFn: FetchFn, req: ProviderRequest): Promise<T> {
  const where = `${req.driver} ${req.operation}`;
  const res = await send(fetchFn, req);
  req.onHeaders?.(res.headers);
  const text = res.body as string;
  const ok = res.status >= 200 && res.status < 300;
  let body: unknown;
  try {
    body = text.trim() === '' ? {} : JSON.parse(text);
  } catch (cause) {
    if (!ok) {
      throw new LaunchwrightError('payments.provider.status', `${where}: HTTP ${res.status}.`, { cause, context: { driver: req.driver, operation: req.operation, status: res.status } });
    }
    throw new LaunchwrightError('payments.provider.answer', `${where}: the answer is not JSON.`, { cause, context: { driver: req.driver, operation: req.operation } });
  }
  if (!ok) {
    const detail = detailOf(body);
    throw new LaunchwrightError('payments.provider.status', `${where}: HTTP ${res.status}${detail ? ` ${detail}` : ''}.`, {
      context: { driver: req.driver, operation: req.operation, status: res.status, ...traceOf(body) },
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
