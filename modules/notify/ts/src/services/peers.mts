// The optional peer `telegram` of notify. The package and its `bot-api` subpath load through
// `optionalPeer` with the literal specifiers of `peer-imports.mjs`, and the interfaces list only the members that notify
// uses, so a project without `telegram` type-checks the notify sources.
// `tests/unit/services/peers.test.mts` assigns the real modules.
import { optionalPeer, type Token } from '@launchwrighthq/kernel';
import { importBotApi, importTelegram } from './peer-imports.mjs';
import type { RecipientResolver } from './recipients.mts';

const TELEGRAM_PEER = '@launchwrighthq/telegram';
const BOT_API_PEER = '@launchwrighthq/telegram/bot-api';

/** The answer of `deliver`, the same as `DeliveryResult` of `telegram`. */
export type TelegramDelivery =
  | { status: 'ok'; messageId?: number }
  | { status: 'retry'; afterMs?: number; reason: string }
  | { status: 'permanent'; reason: string };

/** The part of a `BotApi` of `telegram` that notify calls. */
export interface PeerBotApi {
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

/** The options of `BotApi` that notify sets. */
export interface PeerBotApiOptions {
  token: string;
  apiUrl?: string;
  timeoutMs?: number;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

/** The parts of a `TelegramApiError` of `telegram` that notify reads. `status` is 0 when no answer arrived. */
export interface PeerTelegramApiError extends Error {
  readonly status: number;
  readonly classification: { kind: 'retry'; reason: string; afterMs?: number } | { kind: 'permanent'; reason: string };
}

/** The options of a send that notify sets. `onPause: 'retry'` gives `rate_limited` at once where the default sleeps out a 429. */
export interface PeerSendOptions {
  pause?: 'chat' | 'bot';
  onPause?: 'wait' | 'retry';
}

/** The part of the sender behind `TELEGRAM_SENDER` that notify calls. */
export interface PeerTelegramSender {
  deliver(api: PeerBotApi, method: string, params: Record<string, unknown> & { chat_id: number | string }, opts?: PeerSendOptions): Promise<TelegramDelivery>;
}

/** The part of the managed bot manager behind `TELEGRAM_MANAGED` that notify calls: a send through the bot of one lease. */
export interface PeerManagedBots {
  deliver(leaseId: string, method: string, params: Record<string, unknown> & { chat_id: number | string }, opts?: PeerSendOptions): Promise<TelegramDelivery>;
}

/** The part of the bot registry behind `TELEGRAM_BOTS` that notify calls. `api` throws `telegram.bots.unknown` and `telegram.bots.token`. */
export interface PeerBotRegistry {
  find(botId: number): Promise<{ tenantId: string; active: boolean } | undefined>;
  api(botId: number): Promise<PeerBotApi>;
  forget(botId: number): void;
}

/** The members of `@launchwrighthq/telegram/bot-api` that notify uses. */
export interface BotApiPeer {
  readonly BotApi: new (opts: PeerBotApiOptions) => PeerBotApi;
  readonly TelegramApiError: abstract new (...args: never[]) => PeerTelegramApiError;
}

/** The members of `@launchwrighthq/telegram` that notify uses. `U` is the bot users store, which notify only passes on. */
export interface TelegramPeer<U = unknown> {
  readonly BotApi: new (opts: PeerBotApiOptions) => PeerBotApi;
  readonly TELEGRAM_SENDER: Token<PeerTelegramSender>;
  readonly TELEGRAM_MANAGED: Token<PeerManagedBots>;
  readonly TELEGRAM_BOTS: Token<PeerBotRegistry>;
  readonly TELEGRAM_USERS: Token<U>;
  telegramRecipients(users: () => U): RecipientResolver;
}

/** `@launchwrighthq/telegram`, or undefined when it is not installed. */
export function telegramPeer(): Promise<TelegramPeer | undefined> {
  return optionalPeer<TelegramPeer>(TELEGRAM_PEER, importTelegram);
}

/** `@launchwrighthq/telegram/bot-api`, or undefined when `telegram` is not installed. */
export function botApiPeer(): Promise<BotApiPeer | undefined> {
  return optionalPeer<BotApiPeer>(BOT_API_PEER, importBotApi);
}
