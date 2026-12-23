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
  /**
   * What a send does while its chat or bot is paused, or after a 429. `wait` (default) sleeps and
   * sends again. It does not wait for a pause over `floodCapSec`: it asks Telegram, which may take
   * this chat, and a 429 over the cap reaches the caller. `retry` returns at once: `deliver` gives `{ status: 'retry', reason: 'rate_limited',
   * afterMs }` and `send` throws that `TelegramApiError`, so a job can run again after `afterMs`. A
   * normal slot wait (up to a second, a minute for a group) stays in both.
   */
  onPause?: 'wait' | 'retry';
  signal?: AbortSignal;
  /** Called on each 429, with Telegram's wait. */
  onRateLimited?: (afterMs: number) => void;
}

/** The result of `deliver`, for a channel driver (the `notify` module): it never throws a Bot API error. */
export type DeliveryResult =
  /** `message` is the sent message. A method that answers no whole message, such as `copyMessage`, gives none. */
  | { status: 'ok'; messageId?: number; message?: TgMessage }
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

/** One slot to wait for. Without `policy`, the rate gate gives it. */
interface Slot {
  key: string;
  limit: number;
  windowMs: number;
  policy?: string;
  subject: RateSubject;
}

/** The error of a send that must wait because its chat or bot is paused. */
function pausedError(method: string, afterMs: number, cause?: unknown): TelegramApiError {
  const failure = { status: 429, error_code: 429, description: 'the chat or the bot is paused after a 429' };
  return new TelegramApiError(method, failure, { kind: 'retry', reason: 'rate_limited', afterMs }, cause);
}

/** True for a whole message: `copyMessage` answers only a `message_id`. */
function isMessage(result: { message_id?: number }): result is TgMessage {
  return result.message_id !== undefined && 'chat' in result;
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
   * `checkPause` runs before each sleep. It throws when the send must not wait, and gives true when
   * the send goes out without the slot.
   */
  private async slot(slot: Slot, checkPause: (waitMs: number) => Promise<boolean>, signal?: AbortSignal): Promise<void> {
    const { key, limit, windowMs, policy, subject } = slot;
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
      if (await checkPause(wait)) return;
      await this.clock.sleep(wait, signal);
    }
  }

  /**
   * Waits for the chat slot, then for the bot slot. A paused chat holds no bot slot. A pause of the
   * chat or the bot throws `rate_limited` with `onPause: 'retry'`. With `wait`, a pause longer than
   * `floodCapSec` gives no slot and no error, so the caller asks Telegram.
   */
  async acquire(botId: number, chatId: number | string, opts: SendOptions = {}, method = 'sendMessage'): Promise<void> {
    const longestMs = opts.onPause === 'retry' ? 0 : this.limits.floodCapSec * 1000;
    const checkPause = async (waitMs: number): Promise<boolean> => {
      if (waitMs <= longestMs) return false;
      const gate = this.deps.gate();
      const left = Math.max(await gate.paused(chatKey(botId, chatId)), await gate.paused(botKey(botId)));
      if (left <= longestMs) return false;
      if (opts.onPause === 'retry') throw pausedError(method, left);
      return true;
    };
    const group = typeof chatId === 'number' ? chatId < 0 : chatId.startsWith('-') || chatId.startsWith('@');
    const bot = String(botId);
    const chat = { bot, chat: String(chatId) };
    if (group) await this.slot({ key: chatKey(botId, chatId), limit: this.limits.perGroupPerMin, windowMs: 60_000, policy: CHAT_SEND_POLICY, subject: chat }, checkPause, opts.signal);
    else await this.slot({ key: chatKey(botId, chatId), limit: this.limits.perChatPerSec, windowMs: 1000, policy: CHAT_SEND_POLICY, subject: chat }, checkPause, opts.signal);
    if (opts.paid) await this.slot({ key: botKey(botId), limit: this.limits.paidPerSec, windowMs: 1000, subject: { bot } }, checkPause, opts.signal);
    else await this.slot({ key: botKey(botId), limit: this.limits.perBotPerSec, windowMs: 1000, policy: BOT_SEND_POLICY, subject: { bot } }, checkPause, opts.signal);
  }

  /**
   * Sends one call with a `chat_id`. A 429 pauses the chat (or the bot) and sends again, with no
   * limit on the count, so the message goes out once Telegram takes it. With `onPause: 'retry'`, a
   * 429 or a pause reaches the caller at once. A group that became a supergroup is sent
   * again to the new chat once. Other errors reach the caller.
   */
  async send<T = TgMessage>(api: BotApi, method: string, params: Params & { chat_id: number | string }, opts: SendOptions = {}): Promise<T> {
    let current = params;
    let serverRetries = 0;
    let migrated = false;
    for (;;) {
      await this.acquire(api.botId, current.chat_id, opts, method);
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
            // Only a job that comes back later uses a long pause, so only `retry` writes one.
            if (opts.onPause !== 'retry') throw error;
          }
          const key = opts.pause === 'bot' ? botKey(api.botId) : chatKey(api.botId, current.chat_id);
          await this.deps.gate().pause(key, this.clock.now() + afterMs);
          this.deps.log?.warn('telegram.send.rate_limited', { botId: api.botId, method, pause: opts.pause ?? 'chat', retryAfterMs: afterMs });
          opts.onRateLimited?.(afterMs);
          if (opts.onPause === 'retry') throw c.afterMs === undefined ? pausedError(method, afterMs, error) : error;
          // Under a longer pause of the gate, `acquire` does not wait, so this wait is here.
          if ((await this.deps.gate().paused(key)) > capMs) await this.clock.sleep(afterMs, opts.signal);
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
   * here, unless `onPause` is `retry`; a 5xx after the retries gives `retry`, and a 4xx gives `permanent`. A send that may have
   * reached Telegram (`maybe_sent`) gives `permanent` with that reason, so no channel sends it twice.
   */
  async deliver(api: BotApi, method: string, params: Params & { chat_id: number | string }, opts: SendOptions = {}): Promise<DeliveryResult> {
    try {
      const result = await this.send<{ message_id?: number } | true>(api, method, params, opts);
      if (typeof result !== 'object' || result === null || result.message_id === undefined) return { status: 'ok' };
      const messageId = result.message_id;
      return isMessage(result) ? { status: 'ok', messageId, message: result } : { status: 'ok', messageId };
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
