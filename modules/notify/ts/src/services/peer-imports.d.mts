import type { BotApiPeer, TelegramPeer } from './peers.mts';

/** Imports `@launchwrighthq/telegram`. Rejects when it is not installed. */
export function importTelegram(): Promise<TelegramPeer>;

/** Imports `@launchwrighthq/telegram/bot-api`. Rejects when it is not installed. */
export function importBotApi(): Promise<BotApiPeer>;
