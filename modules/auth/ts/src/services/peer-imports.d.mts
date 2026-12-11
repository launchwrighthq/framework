import type { MailPeer, NotifyPeer, QueuePeer, TelegramMiniAppPeer } from './peers.mts';

/** Imports `@launchwrighthq/mail`. Rejects when it is not installed. */
export function importMail(): Promise<MailPeer>;

/** Imports `@launchwrighthq/queue`. Rejects when it is not installed. */
export function importQueue(): Promise<QueuePeer>;

/** Imports `@launchwrighthq/notify`. Rejects when it is not installed. */
export function importNotify(): Promise<NotifyPeer>;

/** Imports `@launchwrighthq/telegram/miniapp`. Rejects when it is not installed. */
export function importTelegramMiniApp(): Promise<TelegramMiniAppPeer>;
