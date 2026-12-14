import type { Driver } from '@launchwrighthq/kernel';

/** The version of the inbox interface. A breaking change bumps it. */
export const INBOX_SPEC_VERSION = '1';

/** Inbox drivers have no optional abilities yet. */
export const INBOX_CAPABILITIES = [] as const;

/** One unread mail of an alert mailbox, in the shape of the mail post of the status Worker. */
export interface InboxMail {
  /** The id of the mail in the mailbox, for markSeen(). */
  id: string;
  /** The sender address. */
  from: string;
  /** The first recipient address, or an empty string. */
  to: string;
  /** At most 300 characters. */
  subject: string;
  /** Plain text. HTML-only mail becomes text with each link kept. At most 1 500 characters. */
  text: string;
  /** ISO time of the receipt. */
  date: string;
  /** The `Message-ID` of the mail. The status router stores each one once. */
  messageId: string;
}

export interface UnreadQuery {
  /** Only mail received at or after this time. */
  since?: Date | undefined;
  /** The most mails of one read. */
  limit: number;
}

/**
 * A mailbox that the status app pulls alert mail from, for a domain that cannot route mail to the
 * status Worker.
 *
 * unread() gives the unread mail, oldest first, at most `limit`. markSeen() marks mail read, so
 * the next unread() skips it. Both reject with LaunchwrightError `ops.inbox.auth` (credential
 * rejected), `ops.inbox.unavailable` (no answer, 429 or 5xx), `ops.inbox.http` (another status),
 * `ops.inbox.refused` (the mailbox did not mark a mail read) or `ops.inbox.read` (a body it cannot
 * read). No message holds the credential.
 */
export interface InboxDriver extends Driver {
  unread(query: UnreadQuery): Promise<InboxMail[]>;
  markSeen(ids: readonly string[]): Promise<void>;
}
