import { LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';

/**
 * The kind of a failed LLM call. The service decides from the kind alone what to do next:
 * - retry the same link: `rate_limit`, `server`, `network`, `timeout`;
 * - stop and report a caller error: `invalid_request` (HTTP 400 or 422), unless
 *   `limits.<task>.onInvalid` is `next`;
 * - stop: `aborted` (the caller aborted);
 * - go to the next link: every other kind, and a retry kind after the last retry. `rejected` is an
 *   answer that the `accept` check of the request refused, or an answer with no tool call when the
 *   request requires one. `truncated` is an answer that stopped at `max_tokens`, unless
 *   `limits.<task>.onTruncated` is `accept`.
 */
export type LlmErrorKind =
  | 'rate_limit'
  | 'server'
  | 'network'
  | 'timeout'
  | 'invalid_request'
  | 'auth'
  | 'billing'
  | 'not_found'
  | 'refusal'
  | 'blank'
  | 'malformed'
  | 'rejected'
  | 'truncated'
  | 'capacity'
  | 'config'
  | 'unsupported'
  | 'aborted'
  | 'other';

export interface LlmErrorFacts {
  kind: LlmErrorKind;
  /** The HTTP status, when there was a response. */
  status?: number;
  /** The wait that the provider asked for, from `retry-after` or `retry-after-ms`. */
  retryAfterMs?: number;
  driver?: string;
  profile?: string;
  model?: string;
  /** The config key of a profile that is wrong, for a `config` error at boot (for example `baseUrl`). */
  key?: string;
}

/** The code of each kind: `llm.<kind>`, and `llm.request.invalid` for a caller error. */
export function codeOf(kind: LlmErrorKind): string {
  return kind === 'invalid_request' ? 'llm.request.invalid' : `llm.${kind}`;
}

/** A failed LLM call. `context` holds the facts: kind, status, retryAfterMs, driver, profile, model. Never a key. */
export class LlmError extends LaunchwrightError {
  readonly kind: LlmErrorKind;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(facts: LlmErrorFacts, message: string, opts?: { cause?: unknown; code?: string }) {
    super(opts?.code ?? codeOf(facts.kind), message, {
      ...(opts && 'cause' in opts ? { cause: opts.cause } : {}),
      context: { ...facts },
    });
    this.kind = facts.kind;
    this.status = facts.status;
    this.retryAfterMs = facts.retryAfterMs;
  }
}

/** True for a kind that the service retries on the same link. */
export function retriesSame(kind: LlmErrorKind): boolean {
  return kind === 'rate_limit' || kind === 'server' || kind === 'network' || kind === 'timeout';
}

/** True for a kind that the service tries on the next link. */
export function failsOver(kind: LlmErrorKind): boolean {
  return kind !== 'invalid_request' && kind !== 'aborted';
}

/**
 * Words in a 400 body that mark a provider-side refusal (no credit, a quota), not a malformed
 * request. Such a 400 goes to the next link. The list is the same in TS and Python.
 */
export const PROVIDER_400_MARKERS = ['credit balance', 'billing', 'quota', 'insufficient_quota', 'payment required'];

/** Words in a 400 body that mark a refused key (Gemini answers 400 to a bad key). Such a 400 is `auth`. */
export const AUTH_400_MARKERS = ['api_key_invalid', 'api key not valid', 'invalid api key', 'invalid x-api-key'];

/** The kind of an HTTP status. `body` is the response text, used only for the 400 markers. */
export function kindOfStatus(status: number, body = ''): LlmErrorKind {
  if (status === 429) return 'rate_limit';
  if (status === 408) return 'timeout';
  if (status >= 500) return 'server';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 402) return 'billing';
  if (status === 400 || status === 422) {
    const lower = body.toLowerCase();
    if (AUTH_400_MARKERS.some((m) => lower.includes(m))) return 'auth';
    return PROVIDER_400_MARKERS.some((m) => lower.includes(m)) ? 'billing' : 'invalid_request';
  }
  return 'other';
}

/**
 * The wait in milliseconds that a response asks for: `retry-after-ms`, then `retry-after` in
 * seconds or as an HTTP date. Undefined when there is no such header or it does not parse.
 */
export function retryAfterMsOf(headers: { get(name: string): string | null } | undefined, now = systemClock.now()): number | undefined {
  if (!headers) return undefined;
  const ms = headers.get('retry-after-ms');
  if (ms !== null && ms.trim() !== '' && Number.isFinite(Number(ms))) return Math.max(0, Math.round(Number(ms)));
  const value = headers.get('retry-after');
  if (value === null || value.trim() === '') return undefined;
  if (/^\d+(\.\d+)?$/.test(value.trim())) return Math.round(Number(value) * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** A short text of an error for the ledger: the code and the message, cut to 500 characters. */
export function errorSummary(err: unknown): string {
  const text = err instanceof LaunchwrightError ? `${err.code}: ${err.message}` : err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return text.length > 500 ? `${text.slice(0, 497)}...` : text;
}

/** Wraps any error that is not an LlmError: an abort becomes `aborted`, anything else `network`. */
export function asLlmError(err: unknown, facts: Omit<LlmErrorFacts, 'kind'>, signal?: AbortSignal): LlmError {
  if (err instanceof LlmError) return err;
  const message = messageOf(err);
  if (signal?.aborted) return new LlmError({ ...facts, kind: 'aborted' }, `The caller aborted the call: ${message}`, { cause: err });
  const name = err instanceof Error ? err.name : '';
  const kind: LlmErrorKind = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network';
  return new LlmError({ ...facts, kind }, `The call to ${facts.driver ?? 'the provider'} failed: ${message}`, { cause: err });
}
