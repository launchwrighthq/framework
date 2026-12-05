// One error classification for every Bot API call: ok, retry (with a wait when Telegram gives
// one), or permanent with a reason.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** Why a call cannot succeed when it is sent again. */
export type PermanentReason =
  /** 403: the user blocked the bot, the account is deleted, or the bot is not in the chat. */
  | 'blocked'
  /** 403 for another cause, for example a bot that cannot write to a channel. */
  | 'forbidden'
  /** 400: the chat or the user does not exist for this bot. */
  | 'not_found'
  /** 400: a group became a supergroup. `migrateTo` holds the new chat id. */
  | 'migrated'
  /** 400: an edit with the same text and markup. */
  | 'not_modified'
  /** 400 for another cause: the request is wrong. */
  | 'bad_request'
  /** 401: the token is wrong or revoked. */
  | 'unauthorized'
  /** 409: a webhook is set while `getUpdates` runs, or two pollers run. */
  | 'conflict'
  /** 413: the upload is too large. */
  | 'too_large'
  /** Any other answer. */
  | 'unknown';

export type Classification =
  | { kind: 'ok' }
  /**
   * Send the same call again. `afterMs` is Telegram's `retry_after` when it gave one.
   * `not_connected`: the connection never opened, so Telegram got nothing and any call may go again.
   * `maybe_sent`: the connection opened and then failed (a reset, a timeout), so Telegram may have
   * taken the call. A send (`send*`, `copy*`, `forward*`) must not go again.
   */
  | { kind: 'retry'; reason: 'rate_limited' | 'server' | 'not_connected' | 'maybe_sent'; afterMs?: number }
  | { kind: 'permanent'; reason: PermanentReason; migrateTo?: number };

/** The failed answer of a Bot API call, as Telegram sends it. */
export interface BotApiFailure {
  /** The HTTP status. 0 when no answer arrived. */
  status: number;
  /** For status 0: did the connection open? Default `maybe_sent`. */
  network?: 'not_connected' | 'maybe_sent';
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}

const BLOCKED = /blocked|deactivated|kicked|not a member|can't initiate|bot can't send messages to bots|have no rights to send/i;
const NOT_FOUND = /chat not found|user not found|PEER_ID_INVALID|USER_ID_INVALID|chat_id is empty/i;
const NOT_MODIFIED = /message is not modified/i;

/** The error codes of a failed `fetch` that mean the connection never opened. */
const NOT_CONNECTED = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT']);

/** Every error code in the cause chain of a failed `fetch`, the members of an `AggregateError` included. */
export function networkCodes(error: unknown): string[] {
  const codes: string[] = [];
  const queue = [error];
  for (let i = 0; i < queue.length && i < 16; i += 1) {
    const current = queue[i];
    if (!current || typeof current !== 'object') continue;
    const { code, cause, errors } = current as { code?: unknown; cause?: unknown; errors?: unknown };
    if (typeof code === 'string' && !codes.includes(code)) codes.push(code);
    queue.push(cause, ...(Array.isArray(errors) ? errors : []));
  }
  return codes;
}

/**
 * Where a failed `fetch` stopped. Only a failure that never opened a connection is
 * `not_connected`. A reset, a timeout abort or an unknown failure may come after Telegram took
 * the call, so it is `maybe_sent`.
 */
export function networkKind(error: unknown): 'not_connected' | 'maybe_sent' {
  const codes = networkCodes(error);
  return codes.length > 0 && codes.every((c) => NOT_CONNECTED.has(c)) ? 'not_connected' : 'maybe_sent';
}

/** True for a method that posts a message: Telegram must not get it twice. */
export function isSendMethod(method: string): boolean {
  return /^(send|copy|forward)/.test(method);
}

/** Classifies one failed answer. A network failure is `{ status: 0 }` with where it stopped. */
export function classify(failure: BotApiFailure): Classification {
  const code = failure.error_code ?? failure.status;
  const text = failure.description ?? '';
  if (failure.status === 0) return { kind: 'retry', reason: failure.network ?? 'maybe_sent' };
  if (code === 429) {
    const after = failure.parameters?.retry_after;
    return typeof after === 'number' && after >= 0 ? { kind: 'retry', reason: 'rate_limited', afterMs: Math.ceil(after * 1000) } : { kind: 'retry', reason: 'rate_limited' };
  }
  if (code >= 500 || failure.status >= 500) return { kind: 'retry', reason: 'server' };
  if (code === 401 || code === 404) return { kind: 'permanent', reason: 'unauthorized' };
  if (code === 403) return { kind: 'permanent', reason: BLOCKED.test(text) ? 'blocked' : 'forbidden' };
  if (code === 409) return { kind: 'permanent', reason: 'conflict' };
  if (code === 413) return { kind: 'permanent', reason: 'too_large' };
  if (code === 400) {
    const migrateTo = failure.parameters?.migrate_to_chat_id;
    if (typeof migrateTo === 'number') return { kind: 'permanent', reason: 'migrated', migrateTo };
    if (NOT_MODIFIED.test(text)) return { kind: 'permanent', reason: 'not_modified' };
    if (NOT_FOUND.test(text)) return { kind: 'permanent', reason: 'not_found' };
    return { kind: 'permanent', reason: 'bad_request' };
  }
  return { kind: 'permanent', reason: 'unknown' };
}

/** The Bot API token shape: the numeric bot id, a colon, then at least 20 secret characters. */
const TOKEN_SHAPE = /[0-9]{4,}:[A-Za-z0-9_-]{20,}/g;

/**
 * Removes a bot token from a string. Strips the given token and any text in the Bot API token
 * shape (`<bot id>:<secret>`), so no error message or log line carries a token.
 */
export function redactToken(text: string, token?: string): string {
  const stripped = token ? text.split(token).join('[redacted]') : text;
  return stripped.replace(TOKEN_SHAPE, '[redacted]');
}

/**
 * A Bot API call that did not come back `ok`. The message holds the method and Telegram's own
 * description. The token is in the URL of every call, so no error holds the URL, and `redactToken`
 * strips a token from the message and the description in case Telegram ever echoes one.
 */
export class TelegramApiError extends LaunchwrightError {
  readonly method: string;
  readonly status: number;
  readonly description: string;
  readonly classification: Exclude<Classification, { kind: 'ok' }>;

  constructor(method: string, failure: BotApiFailure, classification: Exclude<Classification, { kind: 'ok' }>, cause?: unknown) {
    const reason = classification.reason;
    const rawDescription = failure.description ?? (failure.status === 0 ? 'no answer from the Bot API' : `HTTP ${failure.status}`);
    super(`telegram.api.${reason}`, redactToken(`Bot API ${method} failed (${failure.error_code ?? failure.status}): ${rawDescription}`), {
      cause,
      context: { method, status: failure.status, errorCode: failure.error_code, reason, retryable: classification.kind === 'retry' },
    });
    this.method = method;
    this.status = failure.status;
    this.description = redactToken(rawDescription);
    this.classification = classification;
  }

  get retryable(): boolean {
    return this.classification.kind === 'retry';
  }

  /** Telegram's `retry_after` in ms, when it gave one. */
  get retryAfterMs(): number | undefined {
    return this.classification.kind === 'retry' ? this.classification.afterMs : undefined;
  }

  get reason(): string {
    return this.classification.reason;
  }
}

/** True for an error of a send that a user blocked (403). */
export function isBlocked(error: unknown): boolean {
  return error instanceof TelegramApiError && error.reason === 'blocked';
}

/**
 * The classification of any error. `BotApi` turns a network failure into a `TelegramApiError`, so
 * any other error is a bug in the caller and is permanent.
 */
export function classifyError(error: unknown): Exclude<Classification, { kind: 'ok' }> {
  if (error instanceof TelegramApiError) return error.classification;
  return { kind: 'permanent', reason: 'unknown' };
}
