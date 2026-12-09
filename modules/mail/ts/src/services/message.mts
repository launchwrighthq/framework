import { LaunchwrightError } from '@launchwrighthq/kernel';
import type {
  AddressInput,
  MailAddress,
  MailMessage,
  MailTransport,
  NormalizedMessage,
} from '../drivers/transport/contract.mts';

const EMAIL = /^[^\s@<>()",;:\\[\]]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const NAMED = /^\s*(?:"((?:[^"\\]|\\.)*)"|([^<>"]*?))\s*<([^<>\s]+)>\s*$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const TAG = /^[A-Za-z0-9_-]{1,256}$/;
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,256}$/;
const CONTROL = /[\r\n\0]/;
const MEDIA_TOKEN = "[A-Za-z0-9!#$%&'*+.^_`|~-]+";
/** A media type: `type/subtype`, then `; name=value` parameters whose value is a token or a quoted string. */
const MEDIA_TYPE = new RegExp(
  `^[A-Za-z0-9!#$&^_.+-]{1,127}/[A-Za-z0-9!#$&^_.+-]{1,127}(?:[ \\t]*;[ \\t]*${MEDIA_TOKEN}=(?:${MEDIA_TOKEN}|"(?:[\\t\\x20\\x21\\x23-\\x5b\\x5d-\\x7e]|\\\\[\\t\\x20-\\x7e])*"))*$`,
);
const MEDIA_TYPE_MAX = 255;
/** Headers that the transport sets itself. A message cannot set them. */
const RESERVED_HEADERS = new Set([
  'from',
  'to',
  'cc',
  'bcc',
  'reply-to',
  'subject',
  'date',
  'message-id',
  'sender',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
]);

/** Throws `mail.message.invalid` that names the field. */
export function invalid(field: string, reason: string): never {
  throw new LaunchwrightError('mail.message.invalid', `Mail message field "${field}" ${reason}.`, { context: { field } });
}

/** Throws `mail.capability.missing`. */
export function missingCapability(driver: string, capability: string): never {
  throw new LaunchwrightError('mail.capability.missing', `Mail driver "${driver}" lacks the capability "${capability}".`, {
    context: { driver, capability },
  });
}

/** Parses `local@domain`, `Name <local@domain>` or `{ email, name }`. Returns null for a bad address. */
export function parseAddress(input: AddressInput): MailAddress | null {
  if (typeof input === 'object' && input !== null) {
    const email = typeof input.email === 'string' ? input.email.trim() : '';
    if (!EMAIL.test(email) || email.length > 254) return null;
    if (input.name !== undefined && (typeof input.name !== 'string' || CONTROL.test(input.name))) return null;
    const name = input.name?.trim();
    return name ? { email, name } : { email };
  }
  if (typeof input !== 'string' || CONTROL.test(input)) return null;
  const named = NAMED.exec(input);
  const email = (named ? named[3]! : input).trim();
  if (!EMAIL.test(email) || email.length > 254) return null;
  const name = named ? (named[1] !== undefined ? named[1].replace(/\\(.)/g, '$1') : (named[2] ?? '')).trim() : '';
  return name ? { email, name } : { email };
}

/** `Name <local@domain>`, with the name quoted when it holds special characters, or `local@domain`. */
export function formatAddress(a: MailAddress): string {
  if (!a.name) return a.email;
  const name = /^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ .]*$/.test(a.name) ? a.name : `"${a.name.replace(/["\\]/g, '\\$&')}"`;
  return `${name} <${a.email}>`;
}

function addresses(field: string, input: AddressInput | AddressInput[] | undefined): MailAddress[] {
  if (input === undefined) return [];
  const list = Array.isArray(input) ? input : [input];
  return list.map((item, i) => parseAddress(item) ?? invalid(list.length > 1 ? `${field}.${i}` : field, 'is not an email address'));
}

const encoder = new TextEncoder();

/**
 * Checks a message and gives it in one shape. `from` falls back to `defaultFrom`.
 * Each ability that the message uses must be in the capabilities of `driver`.
 * Throws `mail.message.invalid` or `mail.capability.missing`, before any request.
 */
export function normalizeMessage(message: MailMessage, driver: Pick<MailTransport, 'name' | 'supports'>, defaultFrom?: AddressInput): NormalizedMessage {
  if (typeof message !== 'object' || message === null) invalid('message', 'is not an object');
  const fromInput = message.from ?? defaultFrom;
  if (fromInput === undefined) invalid('from', 'is missing and the driver config has no "from"');
  const from = parseAddress(fromInput) ?? invalid('from', 'is not an email address');
  const to = addresses('to', message.to);
  if (to.length === 0) invalid('to', 'needs at least one address');
  const cc = addresses('cc', message.cc);
  const bcc = addresses('bcc', message.bcc);
  const replyTo = message.replyTo === undefined ? undefined : (parseAddress(message.replyTo) ?? invalid('replyTo', 'is not an email address'));
  if (typeof message.subject !== 'string' || message.subject.trim() === '') invalid('subject', 'is empty');
  if (CONTROL.test(message.subject)) invalid('subject', 'holds a line break');
  if (message.html === undefined && message.text === undefined) invalid('html', 'and "text" are both missing');
  if (message.html !== undefined && typeof message.html !== 'string') invalid('html', 'is not a string');
  if (message.text !== undefined && typeof message.text !== 'string') invalid('text', 'is not a string');

  const headers: Record<string, string> = {};
  const headerEntries = Object.entries(message.headers ?? {});
  if (headerEntries.length > 0 && !driver.supports('headers')) missingCapability(driver.name, 'headers');
  for (const [name, value] of headerEntries) {
    if (!HEADER_NAME.test(name)) invalid(`headers.${name}`, 'is not a header name');
    if (RESERVED_HEADERS.has(name.toLowerCase())) invalid(`headers.${name}`, 'is set by the transport');
    if (typeof value !== 'string' || CONTROL.test(value)) invalid(`headers.${name}`, 'holds a line break');
    headers[name] = value;
  }
  if (message.unsubscribe !== undefined) {
    const { url, oneClick } = message.unsubscribe;
    if (typeof url !== 'string' || CONTROL.test(url) || !/^https:\/\/[^\s<>]+$/.test(url)) invalid('unsubscribe.url', 'is not an https URL');
    if (!driver.supports('headers')) missingCapability(driver.name, 'headers');
    if (Object.keys(headers).some((h) => h.toLowerCase().startsWith('list-unsubscribe'))) invalid('headers.List-Unsubscribe', 'is set by "unsubscribe"');
    headers['List-Unsubscribe'] = `<${url}>`;
    if (oneClick !== false) headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  const attachments = (message.attachments ?? []).map((a, i) => {
    if (!a || typeof a.filename !== 'string' || a.filename.trim() === '' || CONTROL.test(a.filename)) {
      invalid(`attachments.${i}.filename`, 'is empty');
    }
    const content = typeof a.content === 'string' ? encoder.encode(a.content) : a.content;
    if (!(content instanceof Uint8Array)) invalid(`attachments.${i}.content`, 'is not a string or bytes');
    const contentType = a.contentType ?? 'application/octet-stream';
    if (typeof contentType !== 'string' || contentType.length > MEDIA_TYPE_MAX || !MEDIA_TYPE.test(contentType)) invalid(`attachments.${i}.contentType`, 'is not a media type');
    return { filename: a.filename.trim(), content, contentType };
  });
  if (attachments.length > 0 && !driver.supports('attachments')) missingCapability(driver.name, 'attachments');

  const tags: Record<string, string> = {};
  const tagEntries = Object.entries(message.tags ?? {});
  if (tagEntries.length > 0 && !driver.supports('tags')) missingCapability(driver.name, 'tags');
  for (const [name, value] of tagEntries) {
    if (!TAG.test(name) || typeof value !== 'string' || !TAG.test(value)) invalid(`tags.${name}`, 'holds a character other than letters, digits, "_" and "-"');
    tags[name] = value;
  }

  if (message.idempotencyKey !== undefined) {
    if (typeof message.idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(message.idempotencyKey)) {
      invalid('idempotencyKey', 'is not 1 to 256 printable ASCII characters');
    }
    if (!driver.supports('idempotency')) missingCapability(driver.name, 'idempotency');
  }

  return {
    from,
    to,
    cc,
    bcc,
    ...(replyTo ? { replyTo } : {}),
    subject: message.subject,
    ...(message.html !== undefined ? { html: message.html } : {}),
    ...(message.text !== undefined ? { text: message.text } : {}),
    headers,
    attachments,
    tags,
    ...(message.idempotencyKey !== undefined ? { idempotencyKey: message.idempotencyKey } : {}),
    providerOptions: message.providerOptions ?? {},
  };
}

/** Base64 of bytes. */
export function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

/** `<id>` without the angle brackets. */
export function bareMessageId(id: string): string {
  return id.trim().replace(/^<(.*)>$/, '$1');
}
