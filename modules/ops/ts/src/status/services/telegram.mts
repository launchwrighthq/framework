// The Bot API calls of the status app, through `BotApi` of `@launchwrighthq/telegram/bot-api`, an
// optional peer. This file adds the 429 wait of one call and maps each failure to a
// `TelegramError` whose text holds no token.
import { safeFetch } from '@launchwrighthq/http';
import { escapeHtml, LaunchwrightError, messageOf, optionalPeer, systemClock } from '@launchwrighthq/kernel';
import type { FetchLike } from '../../services/http.mts';

type BotApiModule = typeof import('@launchwrighthq/telegram/bot-api');
type BotApiClient = InstanceType<BotApiModule['BotApi']>;
type BotApiError = InstanceType<BotApiModule['TelegramApiError']>;

const loadBotApi = (): Promise<BotApiModule | undefined> => optionalPeer('@launchwrighthq/telegram/bot-api', () => import('@launchwrighthq/telegram/bot-api'));

/** Every text that leaves this file goes through `scrub`, because the Bot API puts the token in the URL path. */
const TOKEN_PATTERN = /\d{3,}:[A-Za-z0-9_-]{20,}/g;
export const REDACTED_TOKEN = '[redacted]';

/** Calls through `safeFetch`. A redirect is not followed, so the token in the path never goes to another host. */
export const botApiFetch: FetchLike = (url, init) => safeFetch(url, { ...init, redirect: 'manual' });

export interface BotApiOptions {
  fetch?: FetchLike;
  /** Waits for a 429 `retry_after`. Tests replace it. */
  sleep?: (ms: number) => Promise<void>;
  /** The longest 429 wait inside one call. A longer one throws `ops.status.telegram.rate`. */
  maxRetryWaitMs?: number;
  /** The most 429 retries of one call. */
  maxRetries?: number;
}

/**
 * A Bot API error. `code` is `ops.status.telegram.api` for an answer with `ok: false`,
 * `.rate` for a 429 that waits too long, `.unavailable` for no answer or a 5xx, `.read` for a
 * body that is not JSON. `context.description` holds the Bot API description, without the token.
 */
export class TelegramError extends LaunchwrightError {}

/** The `fetch` of `BotApi` on top of a `FetchLike`: method, headers and body pass as they are. */
function fetchFor(fetchLike: FetchLike): (input: string, init?: RequestInit) => Promise<Response> {
  return (input, init) =>
    fetchLike(input, {
      method: init?.method ?? 'POST',
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
      ...(init?.signal ? { signal: init.signal } : {}),
    });
}

/** The Bot API client of the status app. It never puts the token in an error, a cause or a log field. */
export class TelegramBotApi {
  private readonly fetchFn: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetryWaitMs: number;
  private readonly maxRetries: number;
  private loaded: { client: BotApiClient; mod: BotApiModule } | undefined;

  constructor(
    private readonly token: string,
    opts: BotApiOptions = {},
  ) {
    this.fetchFn = opts.fetch ?? botApiFetch;
    this.sleep = opts.sleep ?? ((ms) => systemClock.sleep(ms));
    this.maxRetryWaitMs = opts.maxRetryWaitMs ?? 30_000;
    this.maxRetries = opts.maxRetries ?? 3;
  }

  /** Replaces the token, and any text shaped like a bot token, with `[redacted]`. */
  scrub(text: string): string {
    const plain = this.token === '' ? text : text.split(this.token).join(REDACTED_TOKEN);
    return plain.replace(TOKEN_PATTERN, REDACTED_TOKEN);
  }

  /** A copy of an error and its causes with every message scrubbed. The stack is dropped, because it can quote the message. */
  private scrubbed(err: unknown, depth = 0): Error {
    const out = new Error(this.scrub(messageOf(err)));
    out.name = err instanceof Error ? err.name : 'Error';
    out.stack = `${out.name}: ${out.message}`;
    if (depth < 5 && err instanceof Error && err.cause !== undefined) out.cause = this.scrubbed(err.cause, depth + 1);
    return out;
  }

  private async api(): Promise<{ client: BotApiClient; mod: BotApiModule }> {
    if (this.loaded !== undefined) return this.loaded;
    const mod = await loadBotApi();
    if (mod === undefined) {
      throw new TelegramError('ops.status.telegram.missing', 'The status app sends through @launchwrighthq/telegram. Add the telegram package to the project.');
    }
    this.loaded = { client: new mod.BotApi({ token: this.token, fetch: fetchFor(this.fetchFn) }), mod };
    return this.loaded;
  }

  /** Sends one Bot API call. A 429 waits `retry_after` seconds and tries again. */
  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const { client, mod } = await this.api();
    for (let attempt = 0; ; attempt++) {
      try {
        return await client.call<T>(method, params);
      } catch (err) {
        if (!(err instanceof mod.TelegramApiError)) {
          throw new TelegramError('ops.status.telegram.unavailable', `telegram ${method}: ${this.scrub(messageOf(err))}`, { cause: this.scrubbed(err), context: { method } });
        }
        const waitMs = err.reason === 'rate_limited' ? Math.max(0, err.retryAfterMs ?? 1000) : undefined;
        if (waitMs !== undefined && attempt < this.maxRetries && waitMs <= this.maxRetryWaitMs) {
          await this.sleep(waitMs);
          continue;
        }
        throw this.failure(method, err, waitMs);
      }
    }
  }

  /** The `TelegramError` of a failed call, with the token scrubbed from every text. */
  private failure(method: string, err: BotApiError, waitMs: number | undefined): TelegramError {
    const { status } = err;
    const description = this.scrub(err.description);
    const errorCode = Number(err.context.errorCode ?? status);
    if (waitMs !== undefined) {
      return new TelegramError('ops.status.telegram.rate', `telegram ${method}: rate limited, retry after ${waitMs / 1000} s`, {
        context: { method, errorCode, description, retryAfterMs: waitMs },
      });
    }
    if (status === 0) {
      const cause = err.cause ?? err;
      return new TelegramError('ops.status.telegram.unavailable', `telegram ${method}: request to api.telegram.org failed: ${this.scrub(messageOf(cause))}`, {
        cause: this.scrubbed(cause),
        context: { method },
      });
    }
    if (/is not JSON/.test(description)) {
      return new TelegramError('ops.status.telegram.read', `telegram ${method}: api.telegram.org answered ${status} with a body that is not JSON`, {
        cause: this.scrubbed(err),
        context: { method, status },
      });
    }
    const code = status >= 500 ? 'ops.status.telegram.unavailable' : 'ops.status.telegram.api';
    return new TelegramError(code, `telegram ${method}: ${errorCode} ${description}`, { context: { method, errorCode, description } });
  }

  /** Posts a message in HTML, as a reply to `replyTo` when given. Returns its id. */
  async sendMessage(chatId: string, html: string, replyTo?: number): Promise<number> {
    const msg = await this.call<{ message_id: number }>('sendMessage', {
      chat_id: chatId,
      text: html,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      // A reply to a deleted message still goes out, as a plain message.
      ...(replyTo === undefined ? {} : { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }),
    });
    return msg.message_id;
  }

  /** Replaces the text of a message in HTML. */
  async editMessageText(chatId: string, messageId: number, html: string): Promise<void> {
    await this.call<unknown>('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text: html,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
  }
}

/** The Bot API descriptions that mean the message to edit is gone or cannot be edited. */
const GONE = [/message to edit not found/i, /message can't be edited/i, /message_id_invalid/i];

/** True when an edit failed because the message is gone, so a new message must be posted. */
export function isMessageGone(err: unknown): boolean {
  if (!(err instanceof TelegramError) || err.code !== 'ops.status.telegram.api') return false;
  const d = String(err.context.description ?? '');
  return GONE.some((p) => p.test(d));
}

/** True when an edit failed because the text did not change. The message is current. */
export function isNotModified(err: unknown): boolean {
  return err instanceof TelegramError && err.code === 'ops.status.telegram.api' && /message is not modified/i.test(String(err.context.description ?? ''));
}

/** Escapes text for `parse_mode` HTML. The kernel helper, kept under its public name. */
export { escapeHtml };
