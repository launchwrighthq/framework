import { token } from '@launchwrighthq/kernel';
import type { RequestContext } from '@launchwrighthq/http';
import type { NotifyService } from './services/notify.mts';
import type { RecipientResolver } from './services/recipients.mts';
import type { TelegramSenderBridge } from './services/telegram-sender.mts';

/**
 * The notification catalog and sender. A module adds its types in its own `register()`:
 * `app.get(NOTIFY).register(defineNotification({ ... }))`.
 */
export const NOTIFY = token<NotifyService>('notify');

/**
 * Finds the locale, time zone and channel addresses of users. The default knows no addresses: only
 * subscriptions and the in-app feed reach a user. `auth` joins its resolver, and notify joins the
 * resolver of `telegram` (the bot users table) when that module is installed;
 * `combineResolvers` joins several.
 */
export const RECIPIENTS = token<RecipientResolver>('notify.recipients');

/**
 * The `telegram` channel sends through this bridge when it is bound. `notifyProvider` binds it at
 * boot when the `telegram` module is installed (`TELEGRAM_SENDER`).
 */
export const NOTIFY_TELEGRAM_SENDER = token<TelegramSenderBridge>('notify.telegramSender');

/** A device of a user, as the `/v1/notifications/devices` route shows it. */
export interface AccountDevice {
  id: string;
  name: string | null;
  surface: string;
  browser: string | null;
  os: string | null;
  lastSeenAt: Date;
}

/**
 * What notify reads from the account module: the reader's time zone for the send window, the
 * devices of a user, and the visitor of a request before sign-in. `notifyProvider` binds it at
 * boot from `auth` (`DEVICES.timezoneOf`, `DEVICES.timezonesOf`, `DEVICES.list`, `VISITORS`) when that module is
 * installed. Without it, the time zone comes from the recipient, the quiet window or the default.
 */
export interface NotifyAccounts {
  timezoneOf(tenantId: string, userId: string): Promise<string>;
  /** `timezoneOf` of each user, in a count of reads that does not grow with the users. */
  timezonesOf(tenantId: string, userIds: readonly string[]): Promise<Map<string, string>>;
  devices(tenantId: string, userId: string): Promise<AccountDevice[]>;
  /** The visitor id of a request without a session, or undefined. */
  visitorOf(ctx: RequestContext): Promise<string | undefined>;
}

export const NOTIFY_ACCOUNTS = token<NotifyAccounts>('notify.accounts');
