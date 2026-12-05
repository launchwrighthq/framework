// The HTTP call of the channel drivers. Every driver maps an answer to a ChannelResult here, so the
// status rules are the same for every provider.
import { safeFetch } from '@launchwrighthq/http';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { providerRequest, type ProviderResponse, retryAfterMs as retryAfterHeader } from '@launchwrighthq/kernel/fetch';
import type { ChannelResult } from '../drivers/channel/contract.mts';

/** The fetch that HTTP drivers use. Tests pass a stub that answers from recorded fixtures. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * The default fetch: `safeFetch` of the `http` module, which refuses private addresses, with
 * redirects not followed. A bot token or a webhook secret is part of the URL, so a redirect must
 * never carry it to another host.
 */
export const providerFetch: Fetch = (url, init) => safeFetch(url, { ...init, redirect: 'manual' });

export interface Call {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: RequestInit['body'];
  timeoutMs: number;
}

/** An answer that arrived. `json` is undefined when the body is not JSON. */
export interface Answer {
  status: number;
  headers: Headers;
  text: string;
  json: unknown;
}

/** The 3xx, 4xx and 5xx statuses. `providerRequest` returns them, and `byStatus` reads each one. */
const NOT_OK: readonly number[] = Array.from({ length: 300 }, (_, i) => 300 + i);

/** The answer, or a `ChannelResult` for a request that got no answer. */
export async function send(fetchFn: Fetch, call: Call): Promise<Answer | ChannelResult> {
  let res: ProviderResponse;
  try {
    res = await providerRequest(fetchFn, {
      area: 'notify.channel',
      supplier: 'notify',
      req: { method: call.method, url: call.url, ...(call.headers ? { headers: call.headers } : {}), ...(call.body !== undefined ? { body: call.body } : {}) },
      allow: NOT_OK,
      expect: 'text',
      accept: '*/*',
      timeoutMs: call.timeoutMs,
    });
  } catch (cause) {
    // A browser fetch gives a manual redirect as an opaque answer with no status.
    if (cause instanceof LaunchwrightError && cause.code === 'notify.channel.redirect') return { permanent: 'redirect not followed' };
    return noAnswer(cause instanceof LaunchwrightError && cause.cause !== undefined ? cause.cause : cause, call.timeoutMs);
  }
  const text = res.body as string;
  let json: unknown;
  if (text !== '') {
    try {
      json = JSON.parse(text);
    } catch {
      // A body that is not JSON is a valid answer for some providers (Slack gives `ok`).
      json = undefined;
    }
  }
  return { status: res.status, headers: res.headers, text, json };
}

/** True for an answer, false for a ChannelResult of a request without an answer. */
export function isAnswer(v: Answer | ChannelResult): v is Answer {
  return 'status' in v && 'headers' in v;
}

/**
 * The result of a request without an answer. A refused address (`http.fetch.blocked`) is
 * permanent: the address will not change. Every other failure is temporary.
 */
function noAnswer(cause: unknown, timeoutMs: number): ChannelResult {
  if (cause instanceof LaunchwrightError && cause.code === 'http.fetch.blocked') return { permanent: 'blocked address' };
  if ((cause as Error)?.name === 'TimeoutError') return { retry: null, reason: `no answer in ${timeoutMs} ms` };
  return { retry: null, reason: 'no answer' };
}

/** The wait of a `Retry-After` header in milliseconds (seconds or an HTTP date), or null. */
export function retryAfterMs(headers: Headers, now = systemClock.now()): number | null {
  return retryAfterHeader(headers.get('retry-after'), now) ?? null;
}

/**
 * The default status rules: 2xx is ok, 408, 429 and 5xx are temporary, a redirect and every other
 * 4xx are permanent. `code` is a short provider error code for the reason. It never holds body text.
 */
export function byStatus(a: Answer, code?: string): ChannelResult {
  const tail = code ? ` ${code}` : '';
  if (a.status >= 200 && a.status < 300) return { ok: true };
  if (a.status === 429) return { retry: retryAfterMs(a.headers), reason: `HTTP 429${tail}` };
  if (a.status === 408 || a.status >= 500) return { retry: retryAfterMs(a.headers), reason: `HTTP ${a.status}${tail}` };
  if (a.status >= 300 && a.status < 400) return { permanent: `HTTP ${a.status} redirect not followed` };
  return { permanent: `HTTP ${a.status}${tail}` };
}

const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

/** A provider error code that is safe to log, or undefined. Free text never passes. */
export function safeCode(v: unknown): string | undefined {
  if (typeof v === 'number' && Number.isInteger(v)) return String(v);
  return typeof v === 'string' && CODE.test(v) ? v : undefined;
}

/** Throws `notify.channel.address` for an address that the driver cannot use. The message never holds the address. */
export function badAddress(driver: string, what: string, cause?: unknown): never {
  throw new LaunchwrightError('notify.channel.address', `${driver}: the address is not ${what}`, { context: { driver }, ...(cause !== undefined ? { cause } : {}) });
}

/** The webhook URL of an address: `default` is the configured one. Throws `notify.channel.address`. */
export function webhookOf(driver: string, address: string, configured: string | undefined): string {
  const url = address === 'default' ? configured : address;
  if (url === undefined) badAddress(driver, `a webhook URL (address "default" needs config notify.drivers.${driver}.webhookUrl)`);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    badAddress(driver, 'a webhook URL', cause);
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') badAddress(driver, 'an https webhook URL');
  return parsed.toString();
}
