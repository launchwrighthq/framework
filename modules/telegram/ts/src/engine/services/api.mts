// The Bot API client: one `fetch` per call, own types, no client library. `call` reaches any
// method, so a new Bot API method needs no release of this module. The typed methods are the ones
// that the engine and its submodules use.
import { createHmac } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type BotApiFailure, classify, networkKind, TelegramApiError } from './errors.mts';
import {
  type BotCommand,
  type BotCommandScope,
  type InlineKeyboardMarkup,
  isInputFile,
  type MenuButton,
  type ReplyMarkup,
  type TgBotInfo,
  type TgMessage,
  type TgUpdate,
  type TgWebhookInfo,
} from './types.mts';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface BotApiOptions {
  /** The bot token, `<bot id>:<secret>`. */
  token: string;
  /** Default `https://api.telegram.org`. Tests point it at a fake Bot API. */
  apiUrl?: string;
  /** The longest wait for one answer. A long poll adds its own timeout to it. Default 10000. */
  timeoutMs?: number;
  fetch?: FetchFn;
}

export type Params = Record<string, unknown>;

/** The numeric bot id: the part of the token before the colon. Throws on a token without one. */
export function botIdOfToken(token: string): number {
  const at = token.indexOf(':');
  const id = Number(token.slice(0, at));
  if (at <= 0 || !Number.isSafeInteger(id) || id <= 0 || token.length - at < 2) {
    throw new LaunchwrightError('telegram.token.invalid', 'A bot token has the form <bot id>:<secret>.', { context: { key: 'token' } });
  }
  return id;
}

function hasFile(params: Params): boolean {
  return Object.values(params).some(isInputFile);
}

/** Builds the request body: JSON, or multipart when a parameter is a file. */
function encodeBody(params: Params): { body: string | FormData; headers: Record<string, string> } {
  if (!hasFile(params)) return { body: JSON.stringify(params), headers: { 'content-type': 'application/json' } };
  const form = new FormData();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (isInputFile(value)) form.append(key, new Blob([value.bytes as Uint8Array<ArrayBuffer>], { type: value.contentType }), value.filename);
    else form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  return { body: form, headers: {} };
}

export class BotApi {
  readonly botId: number;
  private readonly token: string;
  private readonly apiUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: FetchFn;

  constructor(opts: BotApiOptions) {
    this.botId = botIdOfToken(opts.token);
    this.token = opts.token;
    this.apiUrl = (opts.apiUrl ?? 'https://api.telegram.org').replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  /**
   * A key for `label`, derived from the token (HMAC-SHA256 of the label with the token). The token
   * stays private; a different label gives an unrelated key.
   */
  deriveKey(label: string): Buffer {
    return createHmac('sha256', this.token).update(label).digest();
  }

  /**
   * Calls one Bot API method and returns its `result`. A failed call throws `TelegramApiError`
   * with its classification. A network failure is a `TelegramApiError` with status 0.
   */
  async call<T = unknown>(method: string, params: Params = {}, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<T> {
    const { body, headers } = encodeBody(params);
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? this.timeoutMs);
    const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
    let response: Response;
    try {
      response = await this.fetchFn(`${this.apiUrl}/bot${this.token}/${method}`, { method: 'POST', headers, body, signal });
    } catch (cause) {
      if (opts.signal?.aborted) throw new LaunchwrightError('telegram.api.aborted', `Bot API ${method} was aborted.`, { cause, context: { method } });
      const failure: BotApiFailure = { status: 0, network: networkKind(cause) };
      throw new TelegramApiError(method, failure, classify(failure) as TelegramApiError['classification'], cause);
    }
    let answer: { ok?: boolean; result?: unknown } & Omit<BotApiFailure, 'status'>;
    try {
      answer = (await response.json()) as typeof answer;
    } catch (cause) {
      const failure: BotApiFailure = { status: response.status, description: `the answer is not JSON (HTTP ${response.status})` };
      const c = classify(failure);
      throw new TelegramApiError(method, failure, c.kind === 'ok' ? { kind: 'permanent', reason: 'unknown' } : c, cause);
    }
    if (answer.ok === true) return answer.result as T;
    const failure: BotApiFailure = {
      status: response.status,
      ...(answer.error_code !== undefined ? { error_code: answer.error_code } : {}),
      ...(answer.description !== undefined ? { description: answer.description } : {}),
      ...(answer.parameters !== undefined ? { parameters: answer.parameters } : {}),
    };
    const c = classify(failure);
    throw new TelegramApiError(method, failure, c.kind === 'ok' ? { kind: 'permanent', reason: 'unknown' } : c);
  }

  getMe(): Promise<TgBotInfo> {
    return this.call('getMe');
  }

  sendMessage(chatId: number | string, text: string, extra: Params & { reply_markup?: ReplyMarkup } = {}): Promise<TgMessage> {
    return this.call('sendMessage', { chat_id: chatId, text, ...extra });
  }

  sendPhoto(chatId: number | string, photo: unknown, extra: Params = {}): Promise<TgMessage> {
    return this.call('sendPhoto', { chat_id: chatId, photo, ...extra });
  }

  copyMessage(chatId: number | string, fromChatId: number | string, messageId: number, extra: Params = {}): Promise<{ message_id: number }> {
    return this.call('copyMessage', { chat_id: chatId, from_chat_id: fromChatId, message_id: messageId, ...extra });
  }

  editMessageText(chatId: number | string, messageId: number, text: string, extra: Params & { reply_markup?: InlineKeyboardMarkup } = {}): Promise<TgMessage | true> {
    return this.call('editMessageText', { chat_id: chatId, message_id: messageId, text, ...extra });
  }

  editMessageReplyMarkup(chatId: number | string, messageId: number, markup: InlineKeyboardMarkup | undefined): Promise<TgMessage | true> {
    return this.call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, ...(markup ? { reply_markup: markup } : {}) });
  }

  deleteMessage(chatId: number | string, messageId: number): Promise<true> {
    return this.call('deleteMessage', { chat_id: chatId, message_id: messageId });
  }

  answerCallbackQuery(id: string, extra: { text?: string; show_alert?: boolean; url?: string } = {}): Promise<true> {
    return this.call('answerCallbackQuery', { callback_query_id: id, ...extra });
  }

  getUpdates(params: { offset?: number; limit?: number; timeout?: number; allowed_updates?: string[] }, signal?: AbortSignal): Promise<TgUpdate[]> {
    const longPollMs = (params.timeout ?? 0) * 1000;
    return this.call('getUpdates', params, { timeoutMs: this.timeoutMs + longPollMs, ...(signal ? { signal } : {}) });
  }

  setWebhook(params: { url: string; secret_token: string; allowed_updates?: string[]; max_connections?: number; drop_pending_updates?: boolean }): Promise<true> {
    return this.call('setWebhook', params);
  }

  deleteWebhook(dropPendingUpdates = false): Promise<true> {
    return this.call('deleteWebhook', { drop_pending_updates: dropPendingUpdates });
  }

  getWebhookInfo(): Promise<TgWebhookInfo> {
    return this.call('getWebhookInfo');
  }

  setMyCommands(commands: BotCommand[], scope?: BotCommandScope, languageCode?: string): Promise<true> {
    return this.call('setMyCommands', { commands, ...(scope ? { scope } : {}), ...(languageCode ? { language_code: languageCode } : {}) });
  }

  deleteMyCommands(scope?: BotCommandScope, languageCode?: string): Promise<true> {
    return this.call('deleteMyCommands', { ...(scope ? { scope } : {}), ...(languageCode ? { language_code: languageCode } : {}) });
  }

  getMyCommands(scope?: BotCommandScope, languageCode?: string): Promise<BotCommand[]> {
    return this.call('getMyCommands', { ...(scope ? { scope } : {}), ...(languageCode ? { language_code: languageCode } : {}) });
  }

  setMyName(name: string, languageCode?: string): Promise<true> {
    return this.call('setMyName', { name, ...(languageCode ? { language_code: languageCode } : {}) });
  }

  setMyDescription(description: string, languageCode?: string): Promise<true> {
    return this.call('setMyDescription', { description, ...(languageCode ? { language_code: languageCode } : {}) });
  }

  setMyShortDescription(shortDescription: string, languageCode?: string): Promise<true> {
    return this.call('setMyShortDescription', { short_description: shortDescription, ...(languageCode ? { language_code: languageCode } : {}) });
  }

  setChatMenuButton(menuButton: MenuButton, chatId?: number): Promise<true> {
    return this.call('setChatMenuButton', { menu_button: menuButton, ...(chatId !== undefined ? { chat_id: chatId } : {}) });
  }

  /** Bot API 9.6: the token of a bot that this manager bot manages. */
  getManagedBotToken(botUserId: number): Promise<string> {
    return this.call('getManagedBotToken', { user_id: botUserId });
  }

  createInvoiceLink(params: Params & { title: string; description: string; payload: string; currency: string; prices: Array<{ label: string; amount: number }> }): Promise<string> {
    return this.call('createInvoiceLink', { provider_token: '', ...params });
  }

  answerPreCheckoutQuery(id: string, ok: boolean, errorMessage?: string): Promise<true> {
    return this.call('answerPreCheckoutQuery', { pre_checkout_query_id: id, ok, ...(errorMessage ? { error_message: errorMessage } : {}) });
  }

  refundStarPayment(userId: number, chargeId: string): Promise<true> {
    return this.call('refundStarPayment', { user_id: userId, telegram_payment_charge_id: chargeId });
  }

  editUserStarSubscription(userId: number, chargeId: string, isCanceled: boolean): Promise<true> {
    return this.call('editUserStarSubscription', { user_id: userId, telegram_payment_charge_id: chargeId, is_canceled: isCanceled });
  }

  getStarTransactions(offset = 0, limit = 100): Promise<{ transactions: Array<Record<string, unknown>> }> {
    return this.call('getStarTransactions', { offset, limit });
  }
}
