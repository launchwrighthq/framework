// The rules of the notification screens without a UI library: the badge text, the push prompt,
// the open report and the Telegram write-access ask.
import type { MuteView, NotifyClient } from './client.mts';

export interface NotificationBellProps {
  count: number;
  onClick?: () => void;
  words?: NotifyWords;
}

/** The badge of an unread count: empty for 0, the number up to 99, then `99+`. */
export function badgeText(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

/** The browser permission of notifications. */
export type PushPermission = 'default' | 'granted' | 'denied';

/** What the prompt remembers on the device. */
export interface PushPromptMemory {
  /** App launches so far. */
  sessions: number;
  /** When the user last said "not now", as epoch milliseconds. */
  dismissedAt?: number;
}

export interface PushPromptRules {
  /** Ask from this launch on. Default 1. */
  promptAfterSessions?: number;
  /** Ask again this many days after a "not now". Default 30. */
  promptRetryDays?: number;
}

/**
 * True when the soft push prompt shows: the permission is not answered yet, the app launched
 * `promptAfterSessions` times, and no "not now" is younger than `promptRetryDays`. A `denied` or
 * `granted` permission is final: the prompt never shows.
 */
export function shouldAskPush(permission: PushPermission, memory: PushPromptMemory, now: number, rules: PushPromptRules = {}): boolean {
  if (permission !== 'default') return false;
  if (memory.sessions < (rules.promptAfterSessions ?? 1)) return false;
  if (memory.dismissedAt === undefined) return true;
  return now - memory.dismissedAt >= (rules.promptRetryDays ?? 30) * 86_400_000;
}

/** The id of the mute of each whole type, by type. A mute of one subject does not count. */
export function typeMutes(mutes: MuteView[]): Record<string, string> {
  return Object.fromEntries(mutes.filter((m) => m.subject === null).map((m) => [m.type, m.id]));
}

/** The parameter of the open mark in a link. It matches config `notify.openTracking.param`. */
export const OPEN_PARAM = 'lw_n';

/**
 * Sends the open mark of the launch URL to the beacon once, and gives the URL without it (for
 * `history.replaceState`). Gives null when the URL has no mark. A failed beacon is not an error
 * for the reader: the open is not counted, and the promise rejects for the caller to log.
 */
export async function reportOpened(client: Pick<NotifyClient, 'opened'>, href: string, param = OPEN_PARAM): Promise<string | null> {
  const url = new URL(href);
  const mark = url.searchParams.get(param);
  if (mark === null) return null;
  url.searchParams.delete(param);
  await client.opened(mark);
  return url.toString();
}

/** The part of `Telegram.WebApp` that the write-access ask uses. */
export interface WriteAccessWebApp {
  requestWriteAccess?: (callback: (allowed: boolean) => void) => void;
}

/**
 * Asks Telegram to let the bot write to the user. Gives true when the user allows it. The bot then
 * gets the `write_access_allowed` message, which the `telegram` module records. A client without
 * the method gives false.
 */
export function requestWriteAccess(webApp: WriteAccessWebApp | undefined): Promise<boolean> {
  const ask = webApp?.requestWriteAccess;
  if (ask === undefined) return Promise.resolve(false);
  return new Promise((resolve) => ask.call(webApp, (allowed) => resolve(allowed)));
}

/** The words of the notification screens. A project passes its own for another language. */
export interface NotifyWords {
  bell: (unread: number) => string;
  panelTitle: string;
  empty: string;
  markAllRead: string;
  markRead: string;
  remove: string;
  mute: string;
  unmute: string;
  loadFailed: string;
  retry: string;
  preferencesTitle: string;
  modes: Record<'off' | 'instant' | 'hourly' | 'daily', string>;
  pushTitle: string;
  pushText: string;
  pushAccept: string;
  pushLater: string;
  writeTitle: string;
  writeText: string;
  writeAccept: string;
}

export const NOTIFY_WORDS_EN: NotifyWords = {
  bell: (unread) => (unread === 0 ? 'Notifications' : `Notifications, ${unread} unread`),
  panelTitle: 'Notifications',
  empty: 'No notifications yet.',
  markAllRead: 'Mark all read',
  markRead: 'Mark read',
  remove: 'Delete',
  mute: 'Mute',
  unmute: 'Unmute',
  loadFailed: 'The notifications did not load.',
  retry: 'Try again',
  preferencesTitle: 'Notification settings',
  modes: { off: 'Off', instant: 'At once', hourly: 'Hourly', daily: 'Daily' },
  pushTitle: 'Turn on notifications?',
  pushText: 'Get a message on this device when something needs you.',
  pushAccept: 'Turn on',
  pushLater: 'Not now',
  writeTitle: 'Get messages from the bot?',
  writeText: 'Allow the bot to send you messages in Telegram.',
  writeAccept: 'Allow',
};
