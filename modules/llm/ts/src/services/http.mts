// The HTTP layer of the fetch-based drivers: one request with a timeout, error mapping, and SSE.
import { messageOf, type z } from '@launchwrighthq/kernel';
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

/** Sends one request. A non-2xx status throws LlmError with the kind of the status. The timeout is `profile.timeoutMs`. */
export async function send(call: HttpCall): Promise<Response> {
  const facts = { driver: call.driver, profile: call.profile.name, ...(call.model ? { model: call.model } : {}) };
  const timeout = AbortSignal.timeout(call.profile.timeoutMs);
  const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;
  const isForm = typeof FormData !== 'undefined' && call.body instanceof FormData;
  const headers: Record<string, string> = { ...(call.body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}), ...call.headers };
  let res: Response;
  try {
    res = await (call.profile.fetch ?? fetch)(call.url, {
      method: call.method ?? (call.body === undefined ? 'GET' : 'POST'),
      headers,
      ...(call.body === undefined ? {} : { body: isForm ? (call.body as FormData) : JSON.stringify(call.body) }),
      // A 3xx is never followed, so the API key in a header reaches no other host. It throws below.
      redirect: 'manual',
      signal,
    });
  } catch (err) {
    if (timeout.aborted && !call.signal?.aborted) {
      throw new LlmError({ ...facts, kind: 'timeout' }, `${call.driver} did not answer within ${call.profile.timeoutMs} ms.`, { cause: err });
    }
    throw asLlmError(err, facts, call.signal);
  }
  if (res.ok) return res;
  const text = await res.text().then(
    (t) => t,
    (err: unknown) => `(the error body could not be read: ${messageOf(err)})`,
  );
  const kind = kindOfStatus(res.status, text);
  const retryAfterMs = retryAfterMsOf(res.headers) ?? retryDelayOf(text);
  throw new LlmError(
    { ...facts, kind, status: res.status, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) },
    `${call.driver} answered HTTP ${res.status}: ${text.slice(0, 300)}`,
  );
}

/** Sends one request and checks the JSON answer against `schema`. A body that is not JSON or not of the shape throws `malformed`. */
export async function sendJson<T>(call: HttpCall, schema: z.ZodType<T>): Promise<T> {
  const res = await send(call);
  const text = await res.text();
  const facts = { driver: call.driver, profile: call.profile.name, ...(call.model ? { model: call.model } : {}) };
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
