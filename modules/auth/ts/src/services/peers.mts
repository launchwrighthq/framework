// The optional peers of auth: `mail`, `queue`, `notify` and `telegram/miniapp`. Each one loads
// through `optionalPeer` with a literal specifier of `peer-imports.mjs`, and each interface lists
// only the members that auth calls. A consumer without the peer then type-checks the auth sources.
// The test `tests/unit/services/peers.test.mts` assigns each real peer module to its interface.
import type { Db } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { type Container, type Logger, optionalPeer, type Token, type z } from '@launchwrighthq/kernel';
import { importMail, importNotify, importQueue, importTelegramMiniApp } from './peer-imports.mjs';
import type { AuthRecipientResolver } from './recipients.mts';

const MAIL_PEER = '@launchwrighthq/mail';
const QUEUE_PEER = '@launchwrighthq/queue';
const NOTIFY_PEER = '@launchwrighthq/notify';
const TELEGRAM_MINIAPP_PEER = '@launchwrighthq/telegram/miniapp';

/** A mail that auth sends: a plain text message, or a template of `mail` with its locale and vars. */
export type PeerMailMessage =
  | { to: string; subject: string; text: string }
  | { to: string; template: string; locale: string; vars: Record<string, unknown> };

/** The member of `MailManager` that the auth service calls. */
export interface PeerMailSender {
  send(message: PeerMailMessage): Promise<unknown>;
}

/** The members of `MailManager` that auth calls. */
export interface PeerMailManager extends PeerMailSender {
  addTemplateDir(dir: string): unknown;
}

/** The member of `@launchwrighthq/mail` that auth calls. */
export interface MailPeer {
  readonly MAIL: Token<PeerMailManager>;
}

/** The parts of a queue `JobContext` that the auth jobs read. */
export interface PeerJobContext {
  readonly container: Container;
  readonly log: Logger;
}

/** A job of auth in the shape of `JobDef<void>` of `queue`. */
export interface PeerJobDef {
  kind: string;
  schema: z.ZodType<void>;
  maxAttempts?: number;
  handle(payload: void, ctx: PeerJobContext): Promise<unknown>;
}

/** The members of `@launchwrighthq/queue` that auth calls. */
export interface QueuePeer {
  readonly QUEUE: Token<unknown>;
  readonly OUTBOX: Token<unknown>;
  writeOutbox(tx: Db, event: { name: string; payload: unknown; tenantId: string | null }): Promise<string>;
  schedule(name: string, cron: string, def: PeerJobDef): () => void;
}

/** A device of a user, as `AccountDevice` of `notify`. */
export interface PeerAccountDevice {
  id: string;
  name: string | null;
  surface: string;
  browser: string | null;
  os: string | null;
  lastSeenAt: Date;
}

/** `NotifyAccounts` of `notify`: what notify reads from auth. */
export interface PeerNotifyAccounts {
  timezoneOf(tenantId: string, userId: string): Promise<string>;
  timezonesOf(tenantId: string, userIds: readonly string[]): Promise<Map<string, string>>;
  devices(tenantId: string, userId: string): Promise<PeerAccountDevice[]>;
  visitorOf(ctx: RequestContext): Promise<string | undefined>;
}

/** The members of `@launchwrighthq/notify` that auth calls. */
export interface NotifyPeer {
  readonly RECIPIENTS: Token<AuthRecipientResolver>;
  readonly NOTIFY_ACCOUNTS: Token<PeerNotifyAccounts>;
  combineResolvers(...resolvers: AuthRecipientResolver[]): AuthRecipientResolver;
}

/** The user of a Telegram `initData`, as `InitDataUser` of `telegram/miniapp`. */
export interface PeerInitDataUser {
  id: number;
  firstName: string;
  lastName: string;
  username: string;
  languageCode: string;
  isPremium?: boolean;
}

/** `MiniAppBotResolver` of `telegram/miniapp`: the bots of the active leases of managed bots. */
export interface PeerMiniAppBots {
  allows(tenantId: string, botId: number): Promise<boolean>;
}

/** The members of `@launchwrighthq/telegram/miniapp` that auth calls. */
export interface TelegramMiniAppPeer {
  /** Bound by `telegram` with `telegram.managed.enabled`. */
  readonly MINIAPP_BOTS?: Token<PeerMiniAppBots>;
  verifyInitData(
    raw: string,
    botToken: string,
    opts?: { maxAgeSec?: number; futureSkewSec?: number; now?: number },
  ): { user: PeerInitDataUser; authDate: number; startParam: string };
}

/** `@launchwrighthq/mail`, or undefined when it is not installed. */
export function mailPeer(): Promise<MailPeer | undefined> {
  return optionalPeer<MailPeer>(MAIL_PEER, importMail);
}

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<QueuePeer | undefined> {
  return optionalPeer<QueuePeer>(QUEUE_PEER, importQueue);
}

/** `@launchwrighthq/notify`, or undefined when it is not installed. */
export function notifyPeer(): Promise<NotifyPeer | undefined> {
  return optionalPeer<NotifyPeer>(NOTIFY_PEER, importNotify);
}

/** `@launchwrighthq/telegram/miniapp`, or undefined when the `telegram` package is not installed. */
export function telegramMiniAppPeer(): Promise<TelegramMiniAppPeer | undefined> {
  return optionalPeer<TelegramMiniAppPeer>(TELEGRAM_MINIAPP_PEER, importTelegramMiniApp);
}
