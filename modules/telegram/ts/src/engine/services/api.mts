// The Bot API client: one provider request per call, own types, no client library. `call` reaches any
// method, so a new Bot API method needs no release of this module. The typed methods are the ones
// that the engine and its submodules use.
import { createHmac } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type ProviderResponse, providerRequest } from '@launchwrighthq/kernel/fetch';
import { type BotApiFailure, classify, networkKind, TelegramApiError } from './errors.mts';
import { encodeMultipart, type MultipartPart } from './multipart.mts';
import {
  type BotCommand,
  type BotCommandScope,
  type InlineKeyboardMarkup,
  type InputProfilePhoto,
  isInputFile,
  type MenuButton,
  type ReplyMarkup,
  type TgBotInfo,
  type TgMessage,
  type TgUpdate,
  type TgWebhookInfo,
} from './types.mts';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Every status from 400 to 599: the Bot API answers a failed call with a JSON body of its own. */
const ANSWER_STATUSES: readonly number[] = Array.from({ length: 200 }, (_, i) => 400 + i);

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

/** Builds the request body: JSON, or multipart bytes when a parameter is a file. */
function encodeBody(params: Params): { body: string | Uint8Array<ArrayBuffer>; headers: Record<string, string> } {
  if (!hasFile(params)) return { body: JSON.stringify(params), headers: { 'content-type': 'application/json' } };
  const parts: MultipartPart[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    parts.push([key, isInputFile(value) || typeof value === 'string' ? value : JSON.stringify(value)]);
  }
  const { body, contentType } = encodeMultipart(parts);
  return { body, headers: { 'content-type': contentType } };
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
   * Calls one Bot API method through the kernel `providerRequest` and returns its `result`. A
   * redirect is never followed, so the token in the URL reaches no other host. A failed call
   * throws `TelegramApiError` with its classification. A network failure has status 0.
   */
  async call<T = unknown>(method: string, params: Params = {}, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<T> {
    const { body, headers } = encodeBody(params);
    let res: ProviderResponse;
    try {
      res = await providerRequest(this.fetchFn, {
        area: 'telegram.api',
        supplier: 'Bot API',
        what: method,
        req: { method: 'POST', url: `${this.apiUrl}/bot${this.token}/${method}`, headers, body },
        allow: ANSWER_STATUSES,
        timeoutMs: opts.timeoutMs ?? this.timeoutMs,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
    } catch (err) {
      if (err instanceof LaunchwrightError) throw this.failure(method, err, opts.signal);
      throw err;
    }
    const answer = (res.body ?? {}) as { ok?: boolean; result?: unknown } & Omit<BotApiFailure, 'status'>;
    if (answer.ok === true) return answer.result as T;
    const failure: BotApiFailure = {
      status: res.status,
      ...(answer.error_code !== undefined ? { error_code: answer.error_code } : {}),
      ...(answer.description !== undefined ? { description: answer.description } : {}),
      ...(answer.parameters !== undefined ? { parameters: answer.parameters } : {}),
    };
    const c = classify(failure);
    throw new TelegramApiError(method, failure, c.kind === 'ok' ? { kind: 'permanent', reason: 'unknown' } : c);
  }

  /** The error of a call that `providerRequest` refused: no answer, a redirect, or a body that is not JSON. */
  private failure(method: string, err: LaunchwrightError, signal: AbortSignal | undefined): LaunchwrightError {
    const status = err.context.status;
    if (typeof status !== 'number') {
      if (signal?.aborted) return new LaunchwrightError('telegram.api.aborted', `Bot API ${method} was aborted.`, { cause: err.cause, context: { method } });
      const failure: BotApiFailure = { status: 0, network: networkKind(err.cause) };
      return new TelegramApiError(method, failure, classify(failure) as TelegramApiError['classification'], err.cause);
    }
    const description = err.code === 'telegram.api.read' ? `the answer is not JSON (HTTP ${status})` : `the answer is a redirect, which is not followed (HTTP ${status})`;
    const failure: BotApiFailure = { status, description };
    const c = classify(failure);
    return new TelegramApiError(method, failure, c.kind === 'ok' ? { kind: 'permanent', reason: 'unknown' } : c, err);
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

  /** Uploads `photo` as the profile photo of this bot. The file goes as the multipart part `profile_photo`. */
  setMyProfilePhoto(photo: InputProfilePhoto): Promise<true> {
    const attach = 'attach://profile_photo';
    if (photo.type === 'static') return this.call('setMyProfilePhoto', { photo: { type: 'static', photo: attach }, profile_photo: photo.photo });
    const frame = photo.mainFrameTimestamp !== undefined ? { main_frame_timestamp: photo.mainFrameTimestamp } : {};
    return this.call('setMyProfilePhoto', { photo: { type: 'animated', animation: attach, ...frame }, profile_photo: photo.animation });
  }

  /** Removes the profile photo of this bot. */
  removeMyProfilePhoto(): Promise<true> {
    return this.call('removeMyProfilePhoto');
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
