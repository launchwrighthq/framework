import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { badAddress, type Fetch, providerFetch } from '../../services/http.mts';
import { botApiPeer, type PeerBotApi, type PeerTelegramApiError } from '../../services/peers.mts';
import type { TelegramDelivery, TelegramSenderBridge } from '../../services/telegram-sender.mts';
import { CHANNEL_SPEC_VERSION, type Channel, type ChannelLimits, type ChannelMessage, type ChannelRecipient, type ChannelResult } from './contract.mts';

/** Config of the `telegram` channel (Bot API `sendMessage`). */
export const telegramChannelConfig = z.strictObject({
  /** The bot token from BotFather. It goes only into the request path, never into a log. */
  botToken: z.string().regex(/^\d+:[A-Za-z0-9_-]+$/, 'a bot token looks like 123456:ABC-def'),
  endpoint: z.url().default('https://api.telegram.org'),
  /** Send without a sound. */
  silent: z.boolean().default(false),
  /** Show a preview of the first link in the text. */
  linkPreview: z.boolean().default(false),
  timeoutMs: z.number().int().positive().default(15_000),
  /** Messages per second of the bot. Telegram takes about 30; the campaign path spaces its rows by it. */
  perSecond: z.number().positive().max(1000).default(29),
});
export type TelegramChannelConfig = z.infer<typeof telegramChannelConfig>;

/** The longest text that `sendMessage` takes. */
export const TELEGRAM_MAX_TEXT = 4096;
/** The longest caption of a photo, a video or an animation, counted after the parse of the markup. */
export const TELEGRAM_MAX_CAPTION = 1024;

/** `<chat id>`, `@channel`, or either after `bot:<bot id>:`. */
const ADDRESS = /^(?:bot:(\d{1,15}):)?(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

const MEDIA_METHODS = { photo: 'sendPhoto', video: 'sendVideo', animation: 'sendAnimation' } as const;

/**
 * The `telegram` address of a chat with one bot of the bot registry of `telegram`. A resolver gives
 * it for a user of a tenant bot or a second bot. A plain chat id goes through `botToken`.
 */
export function telegramBotAddress(botId: number, chatId: number | string): string {
  return `bot:${botId}:${chatId}`;
}

/** Answers of the Bot API client and of the telegram sender that mean the chat will never take a message from this bot. */
const GONE_REASONS = ['blocked', 'forbidden', 'not_found'];

/**
 * Telegram Bot API `sendMessage`. When the `telegram` module is in the app, the call goes through
 * its sender (`TELEGRAM_SENDER.deliver()`: the rate gate, the 429 wait, the blocked-chat hook).
 * Else it goes through the Bot API client of `@launchwrighthq/telegram/bot-api`, an optional peer.
 * The address is a chat id or an `@channel` name, and `bot:<bot id>:<chat id>` names the bot
 * (`telegramBotAddress`): the bot registry of `telegram` gives its token, and the bot must belong to
 * the tenant of the recipient.
 *
 * - `html` goes with `parse_mode: HTML`. Without `html`, the title and the text go as plain text.
 * - `action` becomes one inline URL button.
 * - `media` goes with `sendPhoto`, `sendVideo` or `sendAnimation`, and the text is the caption. A text
 *   over `TELEGRAM_MAX_CAPTION` goes as a text with a preview of the media URL above it. With a
 *   file id it gives the permanent reason `caption_too_long`. When Telegram refuses the file of a
 *   URL (it cannot fetch it, or the file is too large), the text goes out in the same way.
 * - 429 with `parameters.retry_after` gives `{ retry: retry_after * 1000 }`. Through the sender, a 429
 *   or a paused chat or bot also gives `paused: true`, so the worker is free and no attempt counts.
 * - A blocked bot and a lost chat give `{ permanent, gone: true }`.
 * - `providerOptions.telegram` merges into the request body.
 * - `data.sender` names a lease of the managed bot manager of `telegram`: the message goes out
 *   through the bot of that lease, with a 429 pausing that bot. Without the module it fails.
 */
export class TelegramChannel extends BaseDriver implements Channel {
  readonly config: TelegramChannelConfig;
  readonly limits: ChannelLimits;
  private readonly fetch: Fetch;
  private readonly sender: () => TelegramSenderBridge | undefined;
  private client: Promise<{ api: PeerBotApi; isApiError: (err: unknown) => err is PeerTelegramApiError }> | undefined;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch; sender?: () => TelegramSenderBridge | undefined } = {}) {
    super('telegram', CHANNEL_SPEC_VERSION, ['html', 'action', 'media']);
    this.config = telegramChannelConfig.parse(cfg);
    this.limits = { perSecond: this.config.perSecond };
    this.fetch = deps.fetch ?? providerFetch;
    this.sender = deps.sender ?? (() => undefined);
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    const [, botId, chat] = ADDRESS.exec(recipient.address) ?? [];
    if (chat === undefined) badAddress(this.name, 'a Telegram chat id');
    const chatId = /^-?\d+$/.test(chat) ? Number(chat) : chat;
    const content = contentOf(message, this.config.linkPreview);
    if (content === undefined) return { permanent: 'telegram caption_too_long' };
    const to = { chatId: Number.isSafeInteger(chatId) ? Number(chatId) : chat, ...(botId !== undefined ? { botId: Number(botId) } : {}), tenantId: recipient.tenantId };
    const result = await this.post(to, message, content);
    if (message.media?.url === undefined || content.method === 'sendMessage' || !fileRefused(result)) return result;
    return this.post(to, message, textOf(message, this.config.linkPreview));
  }

  /** One Bot API call for a message, through the bot of its lease, the bot of its address, or `botToken`. */
  private async post(to: { chatId: number | string; botId?: number; tenantId: string | null }, message: ChannelMessage, content: Content): Promise<ChannelResult> {
    const { method } = content;
    const body = {
      chat_id: to.chatId,
      ...content.params,
      ...(this.config.silent ? { disable_notification: true } : {}),
      ...(message.action ? { reply_markup: { inline_keyboard: [[{ text: message.action.label, url: message.action.url }]] } } : {}),
      ...message.providerOptions?.telegram,
    } as Record<string, unknown> & { chat_id: number | string };
    const sender = this.sender();
    const as = message.data?.['sender'];
    if (typeof as === 'string') {
      if (sender === undefined) return { permanent: 'telegram no_sender' };
      return fromSender(await sender.deliverAs(as, method, body, { pause: 'bot', onPause: 'retry' }));
    }
    const opts = { pause: message.bulk === true ? 'bot' : 'chat', onPause: 'retry' } as const;
    if (to.botId !== undefined) {
      if (sender?.deliverFrom === undefined) return { permanent: 'telegram no_sender' };
      return fromSender(await sender.deliverFrom({ botId: to.botId, tenantId: to.tenantId }, method, body, opts));
    }
    if (sender !== undefined) {
      const bot = { token: this.config.botToken, apiUrl: this.config.endpoint.replace(/\/+$/, ''), timeoutMs: this.config.timeoutMs };
      return fromSender(await sender.deliver(bot, method, body, opts));
    }
    const { api, isApiError } = await this.botApi();
    try {
      const sent = await api.call<{ message_id?: unknown } | undefined>(method, body);
      return typeof sent?.message_id === 'number' ? { ok: true, id: String(sent.message_id) } : { ok: true };
    } catch (err) {
      if (!isApiError(err)) throw err;
      return fromApiError(err);
    }
  }

  /** One Bot API client per channel, over the fetch of the channel. Throws `notify.channel.peer` without the package. */
  private botApi(): Promise<{ api: PeerBotApi; isApiError: (err: unknown) => err is PeerTelegramApiError }> {
    this.client ??= botApiPeer().then((mod) => {
      if (mod === undefined) {
        throw new LaunchwrightError('notify.channel.peer', 'The telegram channel sends through @launchwrighthq/telegram. Install that package.', { context: { driver: 'telegram' } });
      }
      const api = new mod.BotApi({
        token: this.config.botToken,
        apiUrl: this.config.endpoint,
        timeoutMs: this.config.timeoutMs,
        fetch: (url, init) => this.fetch(url, init ?? {}),
      });
      return { api, isApiError: (err: unknown): err is PeerTelegramApiError => err instanceof mod.TelegramApiError };
    });
    return this.client;
  }
}

/** The channel result of an answer of the telegram sender. */
function fromSender(d: TelegramDelivery): ChannelResult {
  if (d.status === 'ok') return d.messageId !== undefined ? { ok: true, id: String(d.messageId) } : { ok: true };
  if (d.status === 'retry') return { retry: d.afterMs ?? null, reason: `telegram ${d.reason}`, ...(d.reason === 'rate_limited' ? { paused: true } : {}) };
  return GONE_REASONS.includes(d.reason) ? { permanent: `telegram ${d.reason}`, gone: true } : { permanent: `telegram ${d.reason}` };
}

/** The channel result of a failed Bot API call. The reason holds the HTTP status and the class, never Telegram's text. */
function fromApiError(err: PeerTelegramApiError): ChannelResult {
  const c = err.classification;
  if (err.status === 0) {
    // safeFetch refused the address before any request: the address will not change.
    if (err.cause instanceof LaunchwrightError && err.cause.code === 'http.fetch.blocked') return { permanent: 'blocked address' };
    return { retry: null, reason: 'no answer' };
  }
  if (c.kind === 'retry') return { retry: c.afterMs ?? null, reason: `HTTP ${err.status}` };
  if (GONE_REASONS.includes(c.reason)) return { permanent: `HTTP ${err.status} chat unreachable`, gone: true };
  return { permanent: `HTTP ${err.status} ${c.reason}` };
}

/** True when Telegram refused the request itself, and not the chat or the bot: the file is the likely cause. */
function fileRefused(result: ChannelResult): boolean {
  return 'permanent' in result && /\b(?:bad_request|too_large)$/.test(result.permanent);
}

/** The method of a message and its content fields. */
interface Content {
  method: string;
  params: Record<string, unknown>;
}

/** The words of a message as Telegram gets them, and their parse mode. */
function wordsOf(m: ChannelMessage): { plain: string; text: string; mode: { parse_mode?: 'HTML' } } {
  const plain = m.title ? `${m.title}\n\n${m.text}` : m.text;
  return m.html !== undefined ? { plain, text: m.html, mode: { parse_mode: 'HTML' } } : { plain, text: plain, mode: {} };
}

/** The content of a message, or undefined for a file id with a text that no caption holds. */
function contentOf(m: ChannelMessage, linkPreview: boolean): Content | undefined {
  const { plain, text, mode } = wordsOf(m);
  const length = m.html !== undefined ? visibleLength(m.html) : plain.length;
  const { media } = m;
  if (media !== undefined && length <= TELEGRAM_MAX_CAPTION) {
    return { method: MEDIA_METHODS[media.kind], params: { [media.kind]: media.url ?? media.fileId, caption: text, ...mode } };
  }
  if (media !== undefined && media.url === undefined) return undefined;
  return textOf(m, linkPreview);
}

/** The message as a text, with a preview of its media URL above it. */
function textOf(m: ChannelMessage, linkPreview: boolean): Content {
  const { plain, text, mode } = wordsOf(m);
  const { media } = m;
  const cut = m.html === undefined && plain.length > TELEGRAM_MAX_TEXT ? `${plain.slice(0, TELEGRAM_MAX_TEXT - 1)}…` : text;
  const preview = media !== undefined ? { url: media.url, prefer_large_media: true, show_above_text: true } : { is_disabled: !linkPreview };
  return { method: 'sendMessage', params: { text: cut, ...mode, link_preview_options: preview } };
}

/** The characters that Telegram counts: a tag counts none and an entity counts one. */
function visibleLength(html: string): number {
  return html.replace(/<[^>]*>/g, '').replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, '.').length;
}
