import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest } from '@launchwrighthq/kernel/fetch';
import type { SendLimits } from './send-queue.mts';

/**
 * The part of `fetch` that the HTTP drivers use. Tests pass a fetch that replays recorded fixtures.
 * A GET of `request` sends no body, so `body` is absent at run time for a GET.
 */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; redirect?: 'manual'; signal?: AbortSignal },
) => Promise<Response>;

/** Options that a driver takes besides its config. */
export interface HttpOptions {
  fetch?: FetchLike;
  /** The cap of the batches that wait, and the drop counter. The managers pass config `observe.maxPendingBatches`. */
  limits?: SendLimits;
}

/** Config keys of an HTTP driver. */
export const httpConfig = {
  /** Milliseconds before a request to the endpoint fails with `<code>` and the cause `observe.http.unavailable`. */
  timeoutMs: z.number().int().positive().default(10_000),
};

/**
 * Sends one request through the kernel `providerRequest` and returns the response. A redirect is
 * never followed. A network failure or a status outside 2xx throws LaunchwrightError(`code`) with
 * the driver, the host and the status, and the kernel error as the cause. The message never holds
 * the URL, a header or the body, so an API key does not leak into a log.
 */
export async function request(
  fetchFn: FetchLike,
  code: string,
  driver: string,
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: string,
  timeoutMs?: number,
): Promise<Response> {
  // A GET has no body: the init leaves `body` out, as fetch requires.
  const send: ProviderFetch = (to, init) => fetchFn(to, init as Parameters<FetchLike>[1]);
  try {
    const res = await providerRequest(send, {
      area: 'observe.http',
      supplier: driver,
      accept: '*/*',
      expect: 'text',
      req: { method, url, headers, ...(body !== undefined ? { body } : {}) },
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    return new Response(res.body === '' ? null : (res.body as string), { status: res.status, headers: res.headers });
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError) || !cause.code.startsWith('observe.http.')) throw cause;
    const { host, status } = cause.context;
    throw new LaunchwrightError(code, cause.message, { cause, context: { driver, host, ...(status !== undefined ? { status } : {}) } });
  }
}

/** Sends a POST. See `request`. */
export function post(
  fetchFn: FetchLike,
  code: string,
  driver: string,
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs?: number,
): Promise<Response> {
  return request(fetchFn, code, driver, 'POST', url, headers, body, timeoutMs);
}

/** Reads a JSON answer. A body that is not JSON throws LaunchwrightError(`code`). */
export async function readJson<T>(res: Response, code: string, driver: string): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch (cause) {
    throw new LaunchwrightError(code, `${driver}: the answer is not JSON: ${text.slice(0, 80)}`, { cause, context: { driver } });
  }
}

/** The default fetch: the global one. */
export const globalFetch: FetchLike = (url, init) => fetch(url, init);
