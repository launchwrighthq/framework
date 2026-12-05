// The HTTP layer of the fetch-based drivers: one request with a timeout, error mapping, and SSE.
import { LaunchwrightError, messageOf, type z } from '@launchwrighthq/kernel';
import { type ProviderCall, providerRequest } from '@launchwrighthq/kernel/fetch';
import { checkAnswer } from './answers.mts';
import { asLlmError, kindOfStatus, LlmError, retryAfterMsOf } from './errors.mts';
import type { DriverProfile } from './types.mts';

export interface HttpCall {
  driver: string;
  profile: DriverProfile;
  model?: string;
  method?: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  /** A JSON body, or a FormData body for a file upload. */
  body?: unknown;
  signal?: AbortSignal;
}

/** Joins a base URL and a path with one `/`. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** The `retryDelay` of a Google `RetryInfo` error detail (`"2s"`), in milliseconds. Gemini sends it in place of `retry-after`. */
export function retryDelayOf(body: string): number | undefined {
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  return m ? Math.round(Number(m[1]) * 1000) : undefined;
}

/** The 3xx, 4xx and 5xx statuses. `providerRequest` returns them, and `send` maps each one to an LlmError kind. */
const NOT_OK: readonly number[] = Array.from({ length: 300 }, (_, i) => 300 + i);

/** The answer of `send`: the status, the headers and the unread body stream. */
export interface StreamAnswer {
  status: number;
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
}

function factsOf(call: HttpCall): { driver: string; profile: string; model?: string } {
  return { driver: call.driver, profile: call.profile.name, ...(call.model ? { model: call.model } : {}) };
}

function requestOf(call: HttpCall): ProviderCall {
  const isForm = typeof FormData !== 'undefined' && call.body instanceof FormData;
  const body = call.body === undefined ? {} : isForm ? { body: call.body as FormData } : { json: call.body };
  return { method: call.method ?? (call.body === undefined ? 'GET' : 'POST'), url: call.url, ...(call.headers ? { headers: call.headers } : {}), ...body };
}

/** The LlmError of a request that got no answer, or of a redirect that a browser fetch hides. */
function transportError(err: unknown, call: HttpCall, timeout: AbortSignal): LlmError {
  const facts = factsOf(call);
  if (err instanceof LaunchwrightError && err.code === 'llm.http.redirect') {
    return new LlmError({ ...facts, kind: kindOfStatus(0), status: 0 }, `${call.driver} answered a redirect, which is not followed.`, { cause: err });
  }
  const cause = err instanceof LaunchwrightError && err.code === 'llm.http.unavailable' && err.cause !== undefined ? err.cause : err;
  if (timeout.aborted && !call.signal?.aborted) {
    return new LlmError({ ...facts, kind: 'timeout' }, `${call.driver} did not answer within ${call.profile.timeoutMs} ms.`, { cause });
  }
  return asLlmError(cause, facts, call.signal);
}

/**
 * Sends one request through the kernel `providerRequest` and returns the unread body. A 3xx is never
 * followed, so the API key in a header reaches no other host. A non-2xx status throws LlmError with
 * the kind of the status. The timeout is `profile.timeoutMs`.
 */
export async function send(call: HttpCall): Promise<StreamAnswer> {
  const timeout = AbortSignal.timeout(call.profile.timeoutMs);
  const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;
  let res: StreamAnswer;
  try {
    const answer = await providerRequest(call.profile.fetch ?? fetch, {
      area: 'llm.http',
      supplier: call.driver,
      req: requestOf(call),
      allow: NOT_OK,
      expect: 'stream',
      accept: '*/*',
      signal,
    });
    res = { status: answer.status, headers: answer.headers, body: answer.body as ReadableStream<Uint8Array> | null };
  } catch (err) {
    throw transportError(err, call, timeout);
  }
  if (res.status >= 200 && res.status < 300) return res;
  const text = await new Response(res.body).text().then(
    (t) => t,
    (err: unknown) => `(the error body could not be read: ${messageOf(err)})`,
  );
  const kind = kindOfStatus(res.status, text);
  const retryAfterMs = retryAfterMsOf(res.headers) ?? retryDelayOf(text);
  throw new LlmError(
    { ...factsOf(call), kind, status: res.status, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) },
    `${call.driver} answered HTTP ${res.status}: ${text.slice(0, 300)}`,
  );
}

/** Sends one request and checks the JSON answer against `schema`. A body that is not JSON or not of the shape throws `malformed`. */
export async function sendJson<T>(call: HttpCall, schema: z.ZodType<T>): Promise<T> {
  const res = await send(call);
  const text = await new Response(res.body).text();
  const facts = factsOf(call);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new LlmError({ kind: 'malformed', ...facts }, `${call.driver} answered with a body that is not JSON: ${text.slice(0, 200)}`, { cause });
  }
  return checkAnswer(schema, value, facts);
}

/** One server-sent event: the `event:` name (empty when absent) and the `data:` text. */
export interface SseEvent {
  event: string;
  data: string;
}

/** Reads server-sent events from a response body. Comment lines and keepalives are skipped. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data: string[] = [];
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        if (line === '') {
          if (data.length > 0) yield { event, data: data.join('\n') };
          event = '';
          data = [];
        } else if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''));
        } else if (line.startsWith('event:')) {
          event = line.slice(6).trim();
        }
      }
      if (done) break;
    }
    if (buffer.trim().startsWith('data:')) data.push(buffer.trim().slice(5).trim());
    if (data.length > 0) yield { event, data: data.join('\n') };
  } finally {
    reader.releaseLock();
  }
}

/** Parses the JSON of one SSE data line and checks it against `schema`. A bad line throws `malformed`. */
export function parseEventJson<T>(e: SseEvent, driver: string, schema: z.ZodType<T>): T {
  let value: unknown;
  try {
    value = JSON.parse(e.data);
  } catch (cause) {
    throw new LlmError({ kind: 'malformed', driver }, `${driver} sent a stream event that is not JSON: ${e.data.slice(0, 200)}`, { cause });
  }
  return checkAnswer(schema, value, { driver });
}
