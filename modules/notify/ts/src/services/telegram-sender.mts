// The bridge from the `telegram` channel of notify to `TELEGRAM_SENDER` of the `telegram` module.
// With the bridge, a notification goes through the one outbound path of telegram (its rate gate,
// its 429 wait, its blocked-chat hook). Without the sender, the channel sends
// through the Bot API client of `@launchwrighthq/telegram/bot-api`.
// The same optional import gives the recipient resolver of telegram (chat ids of the bot users).
import type { Container } from '@launchwrighthq/kernel';
import { type PeerBotApi, type TelegramDelivery, telegramPeer } from './peers.mts';
import type { RecipientResolver } from './recipients.mts';

export type { TelegramDelivery };

/**
 * The recipient resolver of telegram over `TELEGRAM_USERS` (the bot users table: the chat ids of
 * linked app users), or undefined when the package is not installed or its provider is not in the app.
 */
export async function telegramRecipientResolver(app: Container): Promise<RecipientResolver | undefined> {
  const tg = await telegramPeer();
  if (tg === undefined || !app.has(tg.TELEGRAM_USERS)) return undefined;
  return tg.telegramRecipients(() => app.get(tg.TELEGRAM_USERS));
}

/**
 * Sends one Bot API call for a bot token through the telegram sender. `pause` is what a 429 pauses:
 * the chat (default), or the whole bot for a campaign row, so every worker of the bot waits.
 */
export interface TelegramSenderBridge {
  deliver(
    bot: { token: string; apiUrl: string; timeoutMs: number },
    method: string,
    params: Record<string, unknown> & { chat_id: number | string },
    opts?: { pause?: 'chat' | 'bot' },
  ): Promise<TelegramDelivery>;
  /**
   * Sends one Bot API call through the bot of a lease of the managed bot manager: the `sender` of a
   * campaign row. Without the manager, the row fails with the reason `no_sender`.
   */
  deliverAs(
    sender: string,
    method: string,
    params: Record<string, unknown> & { chat_id: number | string },
    opts?: { pause?: 'chat' | 'bot' },
  ): Promise<TelegramDelivery>;
}

/**
 * The bridge over `TELEGRAM_SENDER`, or undefined when the `telegram` package is not installed or
 * its provider is not in the app. One `BotApi` per bot token is kept.
 */
export async function telegramSenderBridge(app: Container): Promise<TelegramSenderBridge | undefined> {
  const tg = await telegramPeer();
  if (tg === undefined || !app.has(tg.TELEGRAM_SENDER)) return undefined;
  const apis = new Map<string, PeerBotApi>();
  return {
    deliver(bot, method, params, opts = {}) {
      const key = `${bot.apiUrl}\n${bot.token}`;
      let api = apis.get(key);
      if (api === undefined) {
        api = new tg.BotApi({ token: bot.token, apiUrl: bot.apiUrl, timeoutMs: bot.timeoutMs });
        apis.set(key, api);
      }
      return app.get(tg.TELEGRAM_SENDER).deliver(api, method, params, opts.pause === undefined ? {} : { pause: opts.pause });
    },
    async deliverAs(sender, method, params, opts = {}) {
      if (!app.has(tg.TELEGRAM_MANAGED)) return { status: 'permanent', reason: 'no_sender' };
      return app.get(tg.TELEGRAM_MANAGED).deliver(sender, method, params, opts.pause === undefined ? {} : { pause: opts.pause });
    },
  };
}
