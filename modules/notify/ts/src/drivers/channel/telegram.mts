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

const CHAT = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

/** Answers of the Bot API client and of the telegram sender that mean the chat will never take a message from this bot. */
const GONE_REASONS = ['blocked', 'forbidden', 'not_found'];

/**
 * Telegram Bot API `sendMessage`. When the `telegram` module is in the app, the call goes through
 * its sender (`TELEGRAM_SENDER.deliver()`: the rate gate, the 429 wait, the blocked-chat hook).
 * Else it goes through the Bot API client of `@launchwrighthq/telegram/bot-api`, an optional peer.
 * The address is a chat id or an `@channel` name.
 *
 * - `html` goes with `parse_mode: HTML`. Without `html`, the title and the text go as plain text.
 * - `action` becomes one inline URL button.
 * - 429 with `parameters.retry_after` gives `{ retry: retry_after * 1000 }`.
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
    super('telegram', CHANNEL_SPEC_VERSION, ['html', 'action']);
    this.config = telegramChannelConfig.parse(cfg);
    this.limits = { perSecond: this.config.perSecond };
    this.fetch = deps.fetch ?? providerFetch;
    this.sender = deps.sender ?? (() => undefined);
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    if (!CHAT.test(recipient.address)) badAddress(this.name, 'a Telegram chat id');
    const chatId = /^-?\d+$/.test(recipient.address) ? Number(recipient.address) : recipient.address;
    const body = {
      chat_id: Number.isSafeInteger(chatId) ? chatId : recipient.address,
      ...textOf(message),
      link_preview_options: { is_disabled: !this.config.linkPreview },
      ...(this.config.silent ? { disable_notification: true } : {}),
      ...(message.action ? { reply_markup: { inline_keyboard: [[{ text: message.action.label, url: message.action.url }]] } } : {}),
      ...message.providerOptions?.telegram,
    } as Record<string, unknown> & { chat_id: number | string };
    const sender = this.sender();
    const as = message.data?.['sender'];
    if (typeof as === 'string') {
      if (sender === undefined) return { permanent: 'telegram no_sender' };
      return fromSender(await sender.deliverAs(as, 'sendMessage', body, { pause: 'bot' }));
    }
    if (sender !== undefined) {
      const bot = { token: this.config.botToken, apiUrl: this.config.endpoint.replace(/\/+$/, ''), timeoutMs: this.config.timeoutMs };
      return fromSender(await sender.deliver(bot, 'sendMessage', body, { pause: message.bulk === true ? 'bot' : 'chat' }));
    }
    const { api, isApiError } = await this.botApi();
    try {
      const sent = await api.call<{ message_id?: unknown } | undefined>('sendMessage', body);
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
  if (d.status === 'retry') return { retry: d.afterMs ?? null, reason: `telegram ${d.reason}` };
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

function textOf(m: ChannelMessage): Record<string, unknown> {
  if (m.html !== undefined) return { text: m.html, parse_mode: 'HTML' };
  const plain = m.title ? `${m.title}\n\n${m.text}` : m.text;
  return { text: plain.length > TELEGRAM_MAX_TEXT ? `${plain.slice(0, TELEGRAM_MAX_TEXT - 1)}…` : plain };
}
