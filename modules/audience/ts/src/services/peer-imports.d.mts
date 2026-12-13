import type { AudienceQueuePeer, NotifyPeer, PaymentsPeer, TelegramPeer } from './peers.mts';

/** Imports `@launchwrighthq/notify`. Rejects when it is not installed. */
export function importNotify(): Promise<NotifyPeer>;

/** Imports `@launchwrighthq/payments`. Rejects when it is not installed. */
export function importPayments(): Promise<PaymentsPeer>;

/** Imports `@launchwrighthq/queue`. Rejects when it is not installed. */
export function importQueue(): Promise<AudienceQueuePeer>;

/** Imports `@launchwrighthq/telegram`. Rejects when it is not installed. */
export function importTelegram(): Promise<TelegramPeer>;
