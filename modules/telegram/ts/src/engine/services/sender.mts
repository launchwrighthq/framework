// The one outbound path: a slot per chat and per bot from the rate gate, then the call. A 429
// pauses the chat (or the bot) for `retry_after` and sends the same call again, so a message is
// never dropped. A `retry_after` over `floodCapSec` is logged once and rethrown, so a punitive
// multi-hour wait does not freeze the sender. A 5xx or a failure before the connection opened is
// retried a few times with backoff. A failure after the connection opened (`maybe_sent`) is not sent again for a send
// method, because Telegram may have posted the message. With the
// `ratelimit` module, the named policies `telegram.send` (subject `bot`) and `telegram.send.chat`
// (subjects `bot` and `chat`) give the slots when they exist. The gate still holds the pauses.
import type { RatePolicies, RateSubject } from '@launchwrighthq/http';
import { type Clock as KernelClock, type Logger, systemClock } from '@launchwrighthq/kernel';
import type { RateGate } from '../../drivers/rate-gate/contract.mts';
import type { BotApi, Params } from './api.mts';
import { isSendMethod, type PermanentReason, TelegramApiError } from './errors.mts';
import type { ReplyMarkup, TgMessage } from './types.mts';

/** The part of the kernel `Clock` that the sender uses. */
export type Clock = Pick<KernelClock, 'now' | 'sleep'>;

export { systemClock };

export interface SendLimits {
  /** Messages per second per bot. Telegram's limit is about 30. Default 29. */
  perBotPerSec: number;
  /** Messages per second per private chat. Default 1. */
  perChatPerSec: number;
  /** Messages per minute per group (a negative chat id). Default 20. */
  perGroupPerMin: number;
  /** Messages per second per bot with `allow_paid_broadcast`. Default 1000. */
  paidPerSec: number;
  /** Retries of a 5xx or a network failure before the error reaches the caller. Default 3. */
  maxServerRetries: number;
  /** The first backoff of a 5xx or a network failure, doubled per retry. Default 500. */
  serverBackoffMs: number;
  /** The honored flood-wait cap in seconds. A `retry_after` over it is rethrown. Default 60. */
  floodCapSec: number;
}

export const DEFAULT_SEND_LIMITS: SendLimits = {
  perBotPerSec: 29,
  perChatPerSec: 1,
  perGroupPerMin: 20,
  paidPerSec: 1000,
  maxServerRetries: 3,
  serverBackoffMs: 500,
  floodCapSec: 60,
};

export interface SendOptions {
  /** What a 429 pauses: the chat (default) or the whole bot (a broadcast). */
  pause?: 'chat' | 'bot';
  /** The send has `allow_paid_broadcast`: the bot limit is `paidPerSec`. */
  paid?: boolean;
  signal?: AbortSignal;
  /** Called on each 429, with Telegram's wait. */
  onRateLimited?: (afterMs: number) => void;
}

/** The result of `deliver`, for a channel driver (the `notify` module): it never throws a Bot API error. */
export type DeliveryResult =
  | { status: 'ok'; messageId?: number }
  | { status: 'retry'; afterMs?: number; reason: string }
  | { status: 'permanent'; reason: PermanentReason | string };

/** The policy of the bot slot. A paid send (`allow_paid_broadcast`) keeps `paidPerSec` of the gate. */
export const BOT_SEND_POLICY = 'telegram.send';
/** The policy of the chat slot, for private chats and groups. */
export const CHAT_SEND_POLICY = 'telegram.send.chat';

export interface SenderDeps {
  gate: () => RateGate;
  /**
   * The named policies of the `ratelimit` module (`RATE_POLICIES` of `http`), read at each send.
   * Without a policy of a name, the gate gives that slot with `limits`.
   */
  policies?: () => RatePolicies | undefined;
  limits?: Partial<SendLimits>;
  clock?: Clock;
  log?: Logger;
  /** Called after a 403 `blocked` answer, so the blocked set learns the chat. */
  onBlocked?: (botId: number, chatId: number | string) => Promise<void>;
}

export class Sender {
  readonly limits: SendLimits;
  private readonly clock: Clock;

  constructor(private readonly deps: SenderDeps) {
    this.limits = { ...DEFAULT_SEND_LIMITS, ...deps.limits };
    this.clock = deps.clock ?? systemClock;
  }

  /**
   * Waits until `key` has a slot. With a policy `policy`, the gate gives only the pause of `key`,
   * and the policy gives the slot for `subject`. Else the gate gives both with `limit` per `windowMs`.
   */
  private async slot(key: string, limit: number, windowMs: number, policy: string | undefined, subject: RateSubject, signal?: AbortSignal): Promise<void> {
    const policies = policy === undefined ? undefined : this.deps.policies?.();
    const named = policies !== undefined && policy !== undefined && policies.has(policy) ? policy : undefined;
    for (;;) {
      const gate = this.deps.gate();
      let wait: number;
      if (policies === undefined || named === undefined) wait = await gate.take(key, limit, windowMs);
      else {
        wait = await gate.paused(key);
        if (wait <= 0) {
          const take = await policies.take(named, subject);
          wait = take.ok ? 0 : Math.max(1, take.retryAfterMs);
        }
      }
      if (wait <= 0) return;
      await this.clock.sleep(wait, signal);
    }
  }

  /** Waits for the chat slot, then for the bot slot. A paused chat holds no bot slot. */
  async acquire(botId: number, chatId: number | string, opts: SendOptions = {}): Promise<void> {
    const group = typeof chatId === 'number' ? chatId < 0 : chatId.startsWith('-') || chatId.startsWith('@');
    const bot = String(botId);
    const chat = { bot, chat: String(chatId) };
    if (group) await this.slot(chatKey(botId, chatId), this.limits.perGroupPerMin, 60_000, CHAT_SEND_POLICY, chat, opts.signal);
    else await this.slot(chatKey(botId, chatId), this.limits.perChatPerSec, 1000, CHAT_SEND_POLICY, chat, opts.signal);
    if (opts.paid) await this.slot(botKey(botId), this.limits.paidPerSec, 1000, undefined, { bot }, opts.signal);
    else await this.slot(botKey(botId), this.limits.perBotPerSec, 1000, BOT_SEND_POLICY, { bot }, opts.signal);
  }

  /**
   * Sends one call with a `chat_id`. A 429 pauses the chat (or the bot) and sends again, with no
   * limit on the count, so the message goes out once Telegram takes it. A group that became a
   * supergroup is sent again to the new chat once. Other errors reach the caller.
   */
  async send<T = TgMessage>(api: BotApi, method: string, params: Params & { chat_id: number | string }, opts: SendOptions = {}): Promise<T> {
    let current = params;
    let serverRetries = 0;
    let migrated = false;
    for (;;) {
      await this.acquire(api.botId, current.chat_id, opts);
      try {
        return await api.call<T>(method, current, opts.signal ? { signal: opts.signal } : {});
      } catch (error) {
        if (!(error instanceof TelegramApiError)) throw error;
        const c = error.classification;
        if (c.kind === 'retry' && c.reason === 'rate_limited') {
          const afterMs = c.afterMs ?? 1000;
          const capMs = this.limits.floodCapSec * 1000;
          if (afterMs > capMs) {
            this.deps.log?.warn('telegram.transport.flood_capped', { botId: api.botId, method, retryAfterMs: afterMs, floodCapMs: capMs });
            throw error;
          }
          const key = opts.pause === 'bot' ? botKey(api.botId) : chatKey(api.botId, current.chat_id);
          await this.deps.gate().pause(key, this.clock.now() + afterMs);
          this.deps.log?.warn('telegram.send.rate_limited', { botId: api.botId, method, pause: opts.pause ?? 'chat', retryAfterMs: afterMs });
          opts.onRateLimited?.(afterMs);
          continue;
        }
        if (c.kind === 'retry' && c.reason === 'maybe_sent' && isSendMethod(method)) {
          this.deps.log?.warn('telegram.send.maybe_sent', { botId: api.botId, method });
          throw error;
        }
        if (c.kind === 'retry') {
          serverRetries += 1;
          if (serverRetries > this.limits.maxServerRetries) throw error;
          await this.clock.sleep(this.limits.serverBackoffMs * 2 ** (serverRetries - 1), opts.signal);
          continue;
        }
        if (c.reason === 'migrated' && c.migrateTo !== undefined && !migrated) {
          migrated = true;
          this.deps.log?.info('telegram.send.migrated', { botId: api.botId, to: c.migrateTo });
          current = { ...current, chat_id: c.migrateTo };
          continue;
        }
        if (c.reason === 'blocked') await this.deps.onBlocked?.(api.botId, current.chat_id);
        throw error;
      }
    }
  }

  /** `sendMessage` through `send`. */
  sendMessage(api: BotApi, chatId: number | string, text: string, extra: Params & { reply_markup?: ReplyMarkup } = {}, opts: SendOptions = {}): Promise<TgMessage> {
    return this.send<TgMessage>(api, 'sendMessage', { chat_id: chatId, text, ...extra }, opts);
  }

  /**
   * A send for a channel driver: the answer is a result, not an error. A 429 is still waited out
   * here; a 5xx after the retries gives `retry`, and a 4xx gives `permanent`. A send that may have
   * reached Telegram (`maybe_sent`) gives `permanent` with that reason, so no channel sends it twice.
   */
  async deliver(api: BotApi, method: string, params: Params & { chat_id: number | string }, opts: SendOptions = {}): Promise<DeliveryResult> {
    try {
      const result = await this.send<{ message_id?: number } | true>(api, method, params, opts);
      const messageId = typeof result === 'object' && result !== null ? result.message_id : undefined;
      return messageId !== undefined ? { status: 'ok', messageId } : { status: 'ok' };
    } catch (error) {
      if (!(error instanceof TelegramApiError)) throw error;
      const c = error.classification;
      if (c.kind === 'retry' && c.reason === 'maybe_sent' && isSendMethod(method)) return { status: 'permanent', reason: 'maybe_sent' };
      if (c.kind === 'retry') return c.afterMs !== undefined ? { status: 'retry', afterMs: c.afterMs, reason: c.reason } : { status: 'retry', reason: c.reason };
      return { status: 'permanent', reason: c.reason };
    }
  }
}

export function chatKey(botId: number, chatId: number | string): string {
  return `chat:${botId}:${chatId}`;
}

export function botKey(botId: number): string {
  return `bot:${botId}`;
}
