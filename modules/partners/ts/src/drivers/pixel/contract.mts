// The driver kind `partners.pixel`: one server event of one fact to the conversions API of an ad
// network. A pixel integration holds the vendor ids, the event map and a sealed credential; the
// deliveries service opens the credential, picks the row of the fact and calls each driver of the
// integration type. A driver never logs a credential, and the request that it gives back for the
// attempt log holds none.
import { type Clock, type Driver, systemClock } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest, retryAfterMs } from '@launchwrighthq/kernel/fetch';

export { sha256 } from '@launchwrighthq/kernel/fs';

/** The version of the PixelDriver interface. A breaking change bumps it. */
export const PIXEL_SPEC_VERSION = '1';

/** The longest part of an answer that an attempt keeps. */
export const ANSWER_BYTES = 4096;

/** What a driver may send about the person of a fact. A product gives more through `PIXEL_IDENTITY`. */
export interface PixelIdentity {
  /** The hex SHA-256 of the user id, or of the visitor key of a visitor. */
  externalId: string;
  /** The hex SHA-256 of the trimmed lower case email. */
  emailHash?: string;
  /** The hex SHA-256 of the email as Google writes it: `googleEmail` of the Data Manager driver. */
  googleEmailHash?: string;
  /** Click ids and browser ids by vendor name: `fbclid`, `fbc`, `fbp`, `ttclid`, `ttp`, `gclid`, `gbraid`, `wbraid`, `ga_client_id`. */
  clickIds: Readonly<Record<string, string>>;
  userAgent?: string;
  ip?: string;
  /** ISO 3166 alpha-2, lower case. */
  country?: string;
}

/** One server event. `eventId` is the fact id, so the browser pixel and the server deduplicate. */
export interface PixelEvent {
  /** The map key: a fact kind or `goal.<n>`. */
  key: string;
  eventId: string;
  at: Date;
  /** The address of the partner link that brought the user, when known. */
  sourceUrl?: string;
  /** The value of a payment in major units. */
  value?: { amount: number; currency: string };
  /** The content keys of a content fact, or the payment id of a payment. */
  contentIds?: readonly string[];
  identity: PixelIdentity;
  /** A test send: the vendor test code or validation mode, never the reports of the partner. */
  test: boolean;
}

/** One call: the vendor ids of the integration, its opened credential and the vendor event of the row. */
export interface PixelCall {
  settings: Readonly<Record<string, unknown>>;
  credential: string | null;
  vendorEvent: string;
  event: PixelEvent;
}

/** The answer that an attempt keeps. */
export interface PixelAnswer {
  headers: Record<string, string>;
  body: string;
}

/**
 * What one call gave. `closedReason` marks a call that sent nothing, such as a fact with no
 * identifier that the vendor takes. `request` is the request as sent, with each credential
 * replaced by `[redacted]`.
 */
export type PixelOutcome =
  | { kind: 'delivered'; status: number; tookMs: number; request: Record<string, unknown>; response?: PixelAnswer }
  | { kind: 'retry'; status: number | null; error: string; tookMs: number; retryAfterMs?: number; request: Record<string, unknown>; response?: PixelAnswer }
  | { kind: 'permanent'; status: number | null; error: string; tookMs: number; closedReason?: string; request?: Record<string, unknown>; response?: PixelAnswer };

/** A driver of the kind. Its capability `test` sends a test event that no report of the partner counts. */
export interface PixelDriver extends Driver {
  /** The host that a log line and the drawer may name. */
  readonly host: string;
  /** The map field that holds the vendor event of this driver, such as `fbEvent`. */
  readonly field: string;
  send(call: PixelCall): Promise<PixelOutcome>;
}

/** The outside world of a driver: the fetch of `providerRequest` and the clock. */
export interface PixelDeps {
  fetch: ProviderFetch<string>;
  clock?: Clock;
}


/** A call that sends nothing: closed with a reason the delivery log shows. */
export const unsent = (reason: string): PixelOutcome => ({ kind: 'permanent', status: null, error: reason, tookMs: 0, closedReason: reason });

/** Every status that a pixel call reads itself rather than as an error of `providerRequest`. */
const ANY_STATUS: readonly number[] = Array.from({ length: 400 }, (_, i) => i + 200).filter((s) => s >= 300);

/** The outcome kind of an HTTP status: 2xx delivered; 408, 425, 429 and 5xx retry; any other permanent. */
export function statusKind(status: number): PixelOutcome['kind'] {
  if (status >= 200 && status < 300) return 'delivered';
  return status === 408 || status === 425 || status === 429 || status >= 500 ? 'retry' : 'permanent';
}

/** A vendor answer read by its body, such as an API that answers 200 with an error code. */
export type AnswerJudge = (status: number, body: string) => { kind: PixelOutcome['kind']; error: string };

export interface PixelPost {
  supplier: string;
  url: string;
  headers?: Record<string, string>;
  json: unknown;
  /** The request as the attempt log keeps it: no credential. */
  shown: Record<string, unknown>;
  /** The URL as the attempt log keeps it, when the URL holds a credential. */
  shownUrl?: string;
  judge?: AnswerJudge;
}

/**
 * One POST through `providerRequest`: no redirect, a timeout of 10 s, and the first 4 KB of the
 * answer. A failure with no answer is a retry. The error names the host, never the URL.
 */
export async function postEvent(deps: PixelDeps, post: PixelPost): Promise<PixelOutcome> {
  const clock = deps.clock ?? systemClock;
  const now = (): number => clock.now();
  const host = new URL(post.url).host;
  const started = now();
  const took = (): number => Math.max(0, Math.round(now() - started));
  const request = { method: 'POST', url: post.shownUrl ?? post.url, body: post.shown };
  let res: Awaited<ReturnType<typeof providerRequest>>;
  try {
    res = await providerRequest(deps.fetch, {
      area: 'partners.pixel',
      supplier: post.supplier,
      what: 'send an event',
      req: { method: 'POST', url: post.url, json: post.json, ...(post.headers !== undefined ? { headers: post.headers } : {}) },
      allow: ANY_STATUS,
      expect: 'text',
      timeoutMs: 10_000,
      clock,
    });
  } catch (cause) {
    const code = cause instanceof Error && 'code' in cause ? String((cause as { code: unknown }).code) : 'error';
    return { kind: 'retry', status: null, error: `${code}: no answer from ${host}`, tookMs: took(), request };
  }
  const body = String(res.body ?? '');
  const headers: Record<string, string> = {};
  res.headers.forEach((value, name) => {
    headers[name] = value;
  });
  const response = { headers, body: Buffer.from(body, 'utf8').subarray(0, ANSWER_BYTES).toString('utf8') };
  const judged = post.judge?.(res.status, body) ?? { kind: statusKind(res.status), error: `HTTP ${res.status} from ${host}` };
  const tookMs = took();
  if (judged.kind === 'delivered') return { kind: 'delivered', status: res.status, tookMs, request, response };
  if (judged.kind === 'permanent') return { kind: 'permanent', status: res.status, error: judged.error, tookMs, request, response };
  const wait = res.status === 429 ? retryAfterMs(headers['retry-after'] ?? null, clock.now()) : undefined;
  return { kind: 'retry', status: res.status, error: judged.error, tookMs, request, response, ...(wait !== undefined ? { retryAfterMs: wait } : {}) };
}

/** The JSON of a body, or null for a body that is not JSON. */
export function jsonOf(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch (cause) {
    // A body that is not JSON names no vendor code: the HTTP status alone decides.
    if (cause instanceof SyntaxError) return null;
    throw cause;
  }
}
