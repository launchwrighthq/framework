// One HTTP attempt of a delivery: sign, POST through `safeFetch`, and classify the answer.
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
  body: string;
  secret: string;
  event: string;
  deliveryId: string;
  timeoutMs: number;
  /** The longest `Retry-After` wait. Absent: `RETRY_AFTER_CAP_MS`. */
  retryAfterCapMs?: number;
  /** The wire format. Absent: `Lw-Signature` v2 and the `Lw-*` headers. */
  signer?: Omit<WebhookSigner, 'envelope'>;
}

/**
 * What one attempt gave.
 * - `delivered`: a 2xx answer.
 * - `retry`: no answer (network error, timeout, DNS failure), or 408, 425, 429 or 5xx.
 * - `permanent`: any other answer (a redirect included), or an address that `safeFetch` refuses.
 */
export type AttemptOutcome =
  | { kind: 'delivered'; status: number; durationMs: number }
  | { kind: 'retry'; status: number | null; error: string; durationMs: number; retryAfterMs?: number }
  | { kind: 'permanent'; status: number | null; error: string; durationMs: number };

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

/**
 * Sends one signed attempt. The request goes through `fetch` (the `safeFetch` of the `http` module)
 * without `allowPrivate`, with `redirect: 'manual'` and a timeout of `timeoutMs`. The body of the
 * answer is not read. An error summary names the host, never the path or the query, because a
 * path can hold a token. `nowMs` gives the signed timestamp and the `durationMs` of the outcome.
 */
export async function attemptDelivery(fetch: SafeFetch, req: AttemptRequest, nowMs: () => number): Promise<AttemptOutcome> {
  const host = new URL(req.url).host;
  const timestampSec = Math.floor(nowMs() / 1000);
  const started = nowMs();
  const duration = () => Math.max(0, Math.round(nowMs() - started));
  let res: Response;
  try {
    res = await fetch(req.url, {
      method: 'POST',
      headers: req.signer
        ? {
            'content-type': 'application/json',
            'user-agent': req.signer.userAgent,
            [req.signer.header]: signerHeader(req.signer, req.secret, timestampSec, req.deliveryId, req.body),
            [req.signer.eventHeader]: req.event,
            [req.signer.deliveryHeader]: req.deliveryId,
          }
        : {
            'content-type': 'application/json',
            'user-agent': USER_AGENT,
            [SIGNATURE_HEADER]: lwSignatureHeader(req.secret, timestampSec, req.deliveryId, req.body),
            [EVENT_HEADER]: req.event,
            [DELIVERY_HEADER]: req.deliveryId,
          },
      body: req.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(req.timeoutMs),
    });
  } catch (error) {
    const durationMs = duration();
    const code = error instanceof LaunchwrightError ? error.code : undefined;
    if (code === 'http.fetch.blocked') {
      return { kind: 'permanent', status: null, error: `http.fetch.blocked: ${host} is or resolves to a private or reserved address`, durationMs };
    }
    if (code === 'http.fetch.dns') return { kind: 'retry', status: null, error: `http.fetch.dns: ${host} does not resolve`, durationMs };
    if (isTimeout(error)) return { kind: 'retry', status: null, error: `timeout: no answer from ${host} within ${req.timeoutMs} ms`, durationMs };
    return { kind: 'retry', status: null, error: `network: ${networkReason(error)} calling ${host}`, durationMs };
  }
  await res.body?.cancel();
  const durationMs = duration();
  const kind = outcomeOf(res.status);
  if (kind === 'delivered') return { kind, status: res.status, durationMs };
  const location = res.status >= 300 && res.status < 400 ? '; an endpoint must not redirect' : '';
  const error = `HTTP ${res.status} from ${host}${location}`;
  if (kind === 'permanent') return { kind, status: res.status, error, durationMs };
  const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'), nowMs(), req.retryAfterCapMs);
  return { kind, status: res.status, error, durationMs, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
}
