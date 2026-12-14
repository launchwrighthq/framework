// The optional peers of the status bot: `telegram` runs the bot and `observe` reads the log lines
// of /errors. Each loads through `optionalPeer` with a variable specifier, and the interfaces list
// only the members that the status bot reads, so a project without them type-checks ops.
// `tests/unit/status/services/bot.test.mts` assigns the real modules to these interfaces.
import { optionalPeer, type Token } from '@launchwrighthq/kernel';

const TELEGRAM_PEER = '@launchwrighthq/telegram';
const OBSERVE_PEER = '@launchwrighthq/observe';

/** A `telegram` access rule that passes the Telegram user ids of `opsStatus.owners`. */
export interface OwnerRule {
  test: (actor: { userId?: number }) => boolean;
}

/** The members of a telegram update context that the status bot reads. */
export interface StatusBotCtx {
  readonly update: {
    readonly my_chat_member?: { chat: { id: number; type: string; title?: string }; new_chat_member: { status: string } };
  };
  readonly chatId: number | undefined;
  readonly userId: number | undefined;
  readonly chat?: { title?: string };
  command?: { name: string; args: string };
  reply(text: string, extra?: Record<string, unknown>): Promise<unknown>;
  allows(rule?: OwnerRule): Promise<boolean>;
}

export type StatusBotHandler = (ctx: StatusBotCtx) => Promise<void>;

/** A telegram feature in the shape that `TELEGRAM_FEATURES.add` takes. */
export interface StatusBotFeature {
  readonly name: string;
  readonly bots: readonly string[];
  readonly commands: Record<string, StatusBotHandler>;
  readonly updates: { readonly my_chat_member: StatusBotHandler };
}

/** A bot of this process, in the shape of `StaticBot` of telegram. */
export interface AttachedBot {
  name: string;
  id: number;
  transport: 'polling' | 'webhook';
  manager: boolean;
}

/** The members of `@launchwrighthq/telegram` that the status bot reads. */
export interface TelegramPeer {
  readonly TELEGRAM: Token<{ startPolling(names?: string[]): Promise<unknown> }>;
  readonly TELEGRAM_BOTS: Token<{ attach(bot: AttachedBot, token: () => Promise<string>): unknown }>;
  readonly TELEGRAM_FEATURES: Token<{ add(...features: StatusBotFeature[]): unknown }>;
  botIdOfToken(token: string): number;
}

/** One stored log line, in the shape of `LogEntry` of observe. */
export interface LogLine {
  time: string;
  level: string;
  msg: string;
  fields: Record<string, unknown>;
}

/** A log read, in the shape of `LogQuery` of observe. */
export interface LogRead {
  text: string;
  since: Date;
  until?: Date;
  limit: number;
}

/** The members of a log driver of observe that /errors reads. */
export interface LogReadDriver {
  readonly name: string;
  supports(cap: string): boolean;
  query?(q: LogRead): Promise<LogLine[]>;
}

/** The members of `@launchwrighthq/observe` that the status bot reads. */
export interface ObservePeer {
  readonly LOGS: Token<{ driver(name?: string): LogReadDriver }>;
}

/** `@launchwrighthq/telegram`, or undefined when it is not installed. */
export function telegramPeer(): Promise<TelegramPeer | undefined> {
  return optionalPeer<TelegramPeer>(TELEGRAM_PEER, () => import(/* @vite-ignore */ TELEGRAM_PEER));
}

/** `@launchwrighthq/observe`, or undefined when it is not installed. */
export function observePeer(): Promise<ObservePeer | undefined> {
  return optionalPeer<ObservePeer>(OBSERVE_PEER, () => import(/* @vite-ignore */ OBSERVE_PEER));
}
