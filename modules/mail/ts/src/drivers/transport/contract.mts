import type { Driver } from '@launchwrighthq/kernel';

/** The version of the MailTransport interface. A breaking change bumps it. */
export const TRANSPORT_SPEC_VERSION = '1';

/**
 * Optional abilities of a transport. A message that needs an ability the driver lacks fails with
 * `mail.capability.missing` before any request.
 * - `attachments`: `attachments` go out as files.
 * - `headers`: `headers` go out as extra headers.
 * - `tags`: `tags` go out and come back in the provider's webhook events.
 * - `idempotency`: `idempotencyKey` makes a repeat within the provider's window send nothing.
 */
export type TransportCapability = 'attachments' | 'headers' | 'tags' | 'idempotency';

export const TRANSPORT_CAPABILITIES: readonly TransportCapability[] = ['attachments', 'headers', 'tags', 'idempotency'];

/** An address: `local@domain`, `Name <local@domain>`, or the parts. */
export type AddressInput = string | MailAddress;

export interface MailAddress {
  email: string;
  name?: string;
}

export interface MailAttachment {
  filename: string;
  /** The file. A string is written as UTF-8. */
  content: Uint8Array | string;
  /** The media type. Left out: `application/octet-stream`. */
  contentType?: string;
}

/** One email to send. */
export interface MailMessage {
  /** Left out: the `from` of the driver config, then the `from` of config section `mail`. */
  from?: AddressInput;
  to: AddressInput | AddressInput[];
  cc?: AddressInput | AddressInput[];
  bcc?: AddressInput | AddressInput[];
  replyTo?: AddressInput;
  subject: string;
  /** At least one of `html` and `text`. */
  html?: string;
  text?: string;
  /** Extra headers. Address, subject, date, message id and MIME headers are refused. */
  headers?: Record<string, string>;
  attachments?: MailAttachment[];
  /** Name to value. Names and values hold letters, digits, `_` and `-`. */
  tags?: Record<string, string> | undefined;
  /** 1 to 256 printable ASCII characters. */
  idempotencyKey?: string;
  /**
   * A bulk message names its unsubscribe link. The message gets `List-Unsubscribe: <url>` and,
   * unless `oneClick` is false, `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058).
   * The `url` must be https. Needs the capability `headers`. A suppression of the reason
   * `unsubscribe` blocks only a message with this field.
   */
  unsubscribe?: { url: string; oneClick?: boolean };
  /** Escape hatch: `{ <driver>: { ... } }`. The named driver merges its entry into the request. */
  providerOptions?: Record<string, Record<string, unknown>>;
}

/** A message after `normalizeMessage`: every address parsed, `from` set, arrays for lists. */
export interface NormalizedMessage {
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  replyTo?: MailAddress;
  subject: string;
  html?: string;
  text?: string;
  headers: Record<string, string>;
  attachments: Array<{ filename: string; content: Uint8Array; contentType: string }>;
  tags: Record<string, string>;
  idempotencyKey?: string;
  providerOptions: Record<string, Record<string, unknown>>;
}

export interface SendResult {
  /**
   * The id that the provider's webhook events carry, without angle brackets. The inbound
   * verifier of the same provider gives it as `messageId`.
   */
  messageId: string;
  /** The driver that sent it. */
  driver: string;
  /** Provider-only data. */
  providerMetadata?: Record<string, unknown>;
}

/** Sends email. One call sends one message to all its recipients. */
export interface MailTransport extends Driver {
  /**
   * Sends one message. Throws `mail.message.invalid` for a bad message and
   * `mail.capability.missing` for an ability the driver lacks, both before any request.
   * A provider refusal throws `mail.transport.rejected`; no answer throws `mail.transport.unreachable`.
   * `context.retryable` is true for no answer, 429 and 5xx. `context.reason` is `recipient` when the
   * driver can tell that the provider refused the address of a recipient for good. Absent, the refusal
   * has another cause or the driver cannot tell.
   */
  send(message: MailMessage): Promise<SendResult>;
}
