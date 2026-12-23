import type { Driver } from '@launchwrighthq/kernel';

/** The version of the Channel interface. A breaking change bumps it. */
export const CHANNEL_SPEC_VERSION = '1';

/**
 * Optional abilities of a channel.
 * - `html`: the channel shows `html` (telegram as HTML, email as the HTML part).
 * - `action`: the channel shows `action` as a button or a link.
 * - `subscriptions`: the addresses come from table `notify_subscriptions` (webpush, expo). A `gone`
 *   result deletes the row.
 * - `inbox`: the channel writes to table `notify_inbox`.
 * - `media`: the channel shows `media`. A channel without it refuses such a message (`refuseMedia`).
 * - `receipts`: the push service gives a later answer per message, and the channel has `receipts()`.
 */
export type ChannelCapability = 'html' | 'action' | 'subscriptions' | 'inbox' | 'media' | 'receipts';

export const CHANNEL_CAPABILITIES: readonly ChannelCapability[] = ['html', 'action', 'subscriptions', 'inbox', 'media', 'receipts'];

/** One recipient address on one channel. */
export interface ChannelRecipient {
  userId: string;
  /** Null for a notification without a tenant. */
  tenantId: string | null;
  /**
   * The address on the channel: a chat id or `bot:<bot id>:<chat id>` (telegram), an email address (email), a phone number in
   * E.164 form (sms), a push subscription as JSON (webpush), an Expo push token (expo), a webhook
   * URL or `default` for the configured webhook (slack, discord), the user id (in-app).
   */
  address: string;
  /** The BCP 47 locale that the message was rendered in. */
  locale: string;
}

/** One picture, video or animation: a public http or https URL, or a file id of the provider. */
export type MessageMedia = { kind: 'photo' | 'video' | 'animation' } & ({ url: string; fileId?: never } | { fileId: string; url?: never });

/**
 * What a definition renders for one channel. Each driver reads the fields it can show and drops
 * the rest, except `media`, which a driver shows or refuses. `text` is plain text and is always set.
 */
export interface Rendered {
  /** A short heading: the email subject, the push title, the inbox title. */
  title?: string;
  /** The plain text body. */
  text: string;
  /** An HTML body, for a driver with capability `html`. The definition escapes it. */
  html?: string;
  /** One button or link, for a driver with capability `action`. */
  action?: { label: string; url: string };
  /** One picture, video or animation, for a driver with capability `media`. */
  media?: MessageMedia;
  /** An email template of the `mail` module, instead of `title`, `text` and `html`. */
  template?: { id: string; vars?: Record<string, unknown> };
  /** Data for the client (push data, inbox data). JSON values only. */
  data?: Record<string, unknown>;
  /** Escape hatch: `{ <driver>: { ... } }`. The named driver merges its entry into the request. */
  providerOptions?: Record<string, Record<string, unknown>>;
}

/** The message that a channel sends: the rendered parts plus the delivery identity. */
export interface ChannelMessage extends Rendered {
  /** The delivery id. Stable across retries, so a driver can use it as an idempotency key. */
  id: string;
  /** The notification type, or `notify.digest` for a digest. */
  type: string;
  /**
   * The unsubscribe link of the type, when it has one. The `email` channel sends it as
   * `List-Unsubscribe` with the one-click header.
   */
  unsubscribeUrl?: string;
  /**
   * True for a row of a campaign (`source_kind` `broadcast`). A channel with one send rate per
   * sender, such as `telegram`, then pauses the whole sender on a rate answer, not only the chat.
   */
  bulk?: boolean;
}

/** The send rate of a channel. The campaign path of `notify` spaces the rows of a page by it. */
export interface ChannelLimits {
  /** The most messages per second that the provider takes from one sender. */
  perSecond: number;
}

/**
 * The result of one send.
 * - `{ ok: true }`: the provider took the message. `id` is the provider message id, when it gives one.
 * - `{ retry, reason }`: a temporary failure. `retry` is the wait in milliseconds that the provider
 *   named (Telegram `retry_after`, HTTP `Retry-After`), or null for the backoff curve. `paused: true`
 *   says that the provider holds the sends for that wait: the retry counts no attempt.
 * - `{ permanent, gone? }`: a retry cannot help. `gone: true` says that the address no longer exists,
 *   so a subscription address is deleted.
 */
export type ChannelResult = { ok: true; id?: string } | { retry: number | null; reason: string; paused?: true } | { permanent: string; gone?: boolean };

/** The later answer of a push service about one message. `gone: true` says that the address no longer exists. */
export type ChannelReceipt = { ok: true } | { failed: string; gone?: boolean };

/** The receipts by provider message id. An id without a receipt yet is absent. Or the failure of the read. */
export type ReceiptsResult = { receipts: Map<string, ChannelReceipt> } | { retry: number | null; reason: string } | { permanent: string };

/**
 * Sends one message to one address. A driver never throws for a provider answer: it maps the answer
 * to a `ChannelResult`. It throws `LaunchwrightError('notify.channel.address')` for an address it
 * cannot use, before any request. The reason strings hold a status and a provider code, never the
 * address or the message text.
 */
export interface Channel extends Driver {
  /** The send rate of the provider, when it has one. Absent: the campaign rows of a page go out at once. */
  readonly limits?: ChannelLimits;
  send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult>;
  /** Reads the receipts of sent messages by their provider ids, 1,000 at most. Only with capability `receipts`. */
  receipts?(ids: readonly string[]): Promise<ReceiptsResult>;
}

/** The permanent result of a message with `media` on a channel without capability `media`, else undefined. */
export function refuseMedia(channel: Driver, message: ChannelMessage): ChannelResult | undefined {
  return message.media === undefined || channel.supports('media') ? undefined : { permanent: 'notify.channel.media' };
}

export function isOk(r: ChannelResult): r is { ok: true; id?: string } {
  return 'ok' in r;
}

export function isRetry(r: ChannelResult): r is { retry: number | null; reason: string; paused?: true } {
  return 'retry' in r;
}

export function isPermanent(r: ChannelResult): r is { permanent: string; gone?: boolean } {
  return 'permanent' in r;
}
