// One HTTP attempt of a delivery: sign, send through `safeFetch`, and classify the answer.
import type { SafeFetch } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { WebhookSigner } from '../config.mts';
import { DELIVERY_HEADER, EVENT_HEADER, lwSignatureHeader, SIGNATURE_HEADER, signerHeader } from './signature.mts';

/** The longest wait that a `Retry-After` header can ask for: 24 hours. A longer wait is cut to it. */
export const RETRY_AFTER_CAP_MS = 86_400_000;

/** The `User-Agent` of each attempt. */
export const USER_AGENT = 'Launchwright-Webhooks/1';

export interface AttemptRequest {
  url: string;
  /**
   * `POST` (the default) sends `body` and signs it. `GET` sends no body and signs the query of
   * `url` without the `?`, so the receiver checks the bytes of the query that it got.
   */
  method?: 'POST' | 'GET';
  /** The body of a `POST`. A `GET` ignores it. */
  body: string;
  /** The signing key. A null `signer` ignores it. */
  secret: string;
  event: string;
  deliveryId: string;
  timeoutMs: number;
  /** The longest `Retry-After` wait. Absent: `RETRY_AFTER_CAP_MS`. */
  retryAfterCapMs?: number;
  /**
   * The wire format. Absent: `Lw-Signature` v2 and the `Lw-*` headers. Null: no signature, event or
   * delivery header, for a receiver that takes a plain postback.
   */
  signer?: Omit<WebhookSigner, 'envelope'> | null;
  /** Keeps the headers and the first `bytes` bytes of the body of the answer in `response`. Absent: the body is not read. */
  keep?: { bytes: number };
}

/** The answer that an attempt keeps with `keep`: the headers, and the start of the body as UTF-8. */
export interface AttemptResponse {
  headers: Record<string, string>;
  body: string;
}

/**
 * What one attempt gave.
 * - `delivered`: a 2xx answer.
 * - `retry`: no answer (network error, timeout, DNS failure), or 408, 425, 429 or 5xx.
 * - `permanent`: any other answer (a redirect included), or an address that `safeFetch` refuses.
 */
export type AttemptOutcome =
  | { kind: 'delivered'; status: number; durationMs: number; response?: AttemptResponse }
  | { kind: 'retry'; status: number | null; error: string; durationMs: number; retryAfterMs?: number; response?: AttemptResponse }
  | { kind: 'permanent'; status: number | null; error: string; durationMs: number; response?: AttemptResponse };

const RETRY_STATUSES = new Set([408, 425, 429]);

/** The outcome kind of an HTTP status. A redirect is permanent: it is never followed. */
export function outcomeOf(status: number): AttemptOutcome['kind'] {
  if (status >= 200 && status < 300) return 'delivered';
  return RETRY_STATUSES.has(status) || status >= 500 ? 'retry' : 'permanent';
}

/**
 * The wait that a `Retry-After` header asks for, in milliseconds: delta seconds or an HTTP date
 * (RFC 9110 10.2.3). A wait above `capMs` is cut to it. Undefined when the header is absent,
 * unreadable, or not in the future.
 */
export function parseRetryAfter(header: string | null, nowMs: number, capMs = RETRY_AFTER_CAP_MS): number | undefined {
  if (header === null) return undefined;
  const value = header.trim();
  let ms: number;
  if (/^\d+$/.test(value)) ms = Number(value) * 1000;
  else if (/[a-z]/i.test(value)) ms = Date.parse(value) - nowMs;
  else return undefined;
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.min(ms, capMs);
}

/** Each error in the cause chain, the first one included. */
function causes(error: unknown): unknown[] {
  const out: unknown[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && out.length < 8) {
    out.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  return out;
}

/** The socket code (`ECONNREFUSED`) or the class name of the deepest cause. */
function networkReason(error: unknown): string {
  for (const e of causes(error).reverse()) {
    const code = typeof e === 'object' && e !== null && 'code' in e ? (e as { code: unknown }).code : undefined;
    if (typeof code === 'string' && !code.startsWith('http.')) return code;
  }
  const deepest = causes(error).pop();
  return deepest instanceof Error ? deepest.name || 'Error' : typeof deepest;
}

function isTimeout(error: unknown): boolean {
  return causes(error).some((e) => e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'));
}

/** The signed content of an attempt: the body of a `POST`, or the query of a `GET` without the `?`. */
export function signedContent(req: Pick<AttemptRequest, 'method' | 'url' | 'body'>): string {
  return req.method === 'GET' ? new URL(req.url).search.slice(1) : req.body;
}

function attemptHeaders(req: AttemptRequest, timestampSec: number): Record<string, string> {
  const type: Record<string, string> = req.method === 'GET' ? {} : { 'content-type': 'application/json' };
  if (req.signer === null) return { ...type, 'user-agent': USER_AGENT };
  const signed = signedContent(req);
  if (req.signer) {
    return {
      ...type,
      'user-agent': req.signer.userAgent,
      [req.signer.header]: signerHeader(req.signer, req.secret, timestampSec, req.deliveryId, signed),
      [req.signer.eventHeader]: req.event,
      [req.signer.deliveryHeader]: req.deliveryId,
    };
  }
  return {
    ...type,
    'user-agent': USER_AGENT,
    [SIGNATURE_HEADER]: lwSignatureHeader(req.secret, timestampSec, req.deliveryId, signed),
    [EVENT_HEADER]: req.event,
    [DELIVERY_HEADER]: req.deliveryId,
  };
}

/** One more part of a body, or null at its end. A body that breaks off ends there. */
async function nextPart(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<Uint8Array | null> {
  try {
    return (await reader.read()).value ?? null;
  } catch {
    // eslint-disable-next-line no-restricted-syntax -- the status decides the attempt, and the body is only kept for the log.
    return null;
  }
}

/** A text without its NUL characters: Postgres stores none in a `text` or a `jsonb`. */
const storable = (text: string): string => text.replaceAll('\u0000', '');

/** The headers and the first `bytes` bytes of the body. The rest of the body is not read. */
async function keepAnswer(res: Response, bytes: number): Promise<AttemptResponse> {
  const headers: Record<string, string> = {};
  res.headers.forEach((value, name) => {
    headers[name] = storable(value);
  });
  const reader = res.body?.getReader();
  if (reader === undefined) return { headers, body: '' };
  const parts: Uint8Array[] = [];
  let size = 0;
  while (size < bytes) {
    const value = await nextPart(reader);
    if (value === null) break;
    parts.push(value);
    size += value.byteLength;
  }
  // eslint-disable-next-line no-restricted-syntax -- a body that broke off has nothing to cancel, and the answer is read.
  await reader.cancel().catch(() => undefined);
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return { headers, body: storable(new TextDecoder('utf-8', { fatal: false }).decode(all.subarray(0, bytes))) };
}

/** The outcome of a fetch that threw. The error names the host, never the path or the query. */
function fetchFailure(error: unknown, host: string, timeoutMs: number, durationMs: number): AttemptOutcome {
  const code = error instanceof LaunchwrightError ? error.code : undefined;
  if (code === 'http.fetch.blocked') {
    return { kind: 'permanent', status: null, error: `http.fetch.blocked: ${host} is or resolves to a private or reserved address`, durationMs };
  }
  if (code === 'http.fetch.dns') return { kind: 'retry', status: null, error: `http.fetch.dns: ${host} does not resolve`, durationMs };
  if (isTimeout(error)) return { kind: 'retry', status: null, error: `timeout: no answer from ${host} within ${timeoutMs} ms`, durationMs };
  return { kind: 'retry', status: null, error: `network: ${networkReason(error)} calling ${host}`, durationMs };
}

/**
 * Sends one attempt, signed unless `signer` is null. The request goes through `fetch` (the `safeFetch` of the `http` module)
 * without `allowPrivate`, with `redirect: 'manual'` and a timeout of `timeoutMs`. The body of the
 * answer is read only with `keep`. An error summary names the host, never the path or the query,
 * because a path can hold a token. `nowMs` gives the signed timestamp and the `durationMs` of the
 * outcome.
 */
export async function attemptDelivery(fetch: SafeFetch, req: AttemptRequest, nowMs: () => number): Promise<AttemptOutcome> {
  const host = new URL(req.url).host;
  const timestampSec = Math.floor(nowMs() / 1000);
  const started = nowMs();
  const duration = () => Math.max(0, Math.round(nowMs() - started));
  const method = req.method ?? 'POST';
  let res: Response;
  try {
    res = await fetch(req.url, {
      method,
      headers: attemptHeaders(req, timestampSec),
      ...(method === 'POST' ? { body: req.body } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(req.timeoutMs),
    });
  } catch (error) {
    return fetchFailure(error, host, req.timeoutMs, duration());
  }
  const kept = req.keep === undefined ? undefined : await keepAnswer(res, req.keep.bytes);
  if (kept === undefined) await res.body?.cancel();
  const response = kept === undefined ? {} : { response: kept };
  const durationMs = duration();
  const kind = outcomeOf(res.status);
  if (kind === 'delivered') return { kind, status: res.status, durationMs, ...response };
  const location = res.status >= 300 && res.status < 400 ? '; an endpoint must not redirect' : '';
  const error = `HTTP ${res.status} from ${host}${location}`;
  if (kind === 'permanent') return { kind, status: res.status, error, durationMs, ...response };
  const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'), nowMs(), req.retryAfterCapMs);
  return { kind, status: res.status, error, durationMs, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}), ...response };
}
