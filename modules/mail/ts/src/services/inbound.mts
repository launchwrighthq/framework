// Provider webhooks of mail. The signature, header and timestamp checks use the kernel crypto kit.
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { checkTimestamp, hmacBase64, hmacHex, parseSignatureHeader, safeEqual } from '@launchwrighthq/kernel/crypto';
import type { MailInboundConfig } from '../config.mts';

/** The provider events that `verify` keeps. Other events give no entry. */
export type MailEventType = 'delivered' | 'bounced' | 'complained' | 'opened' | 'clicked';

/** A provider webhook event in one shape. */
export interface NormalizedEvent {
  type: MailEventType;
  /** The `messageId` that `send()` of the same provider gave. */
  messageId: string;
  at: Date;
  /** The provider that sent the webhook. */
  driver: string;
  /** The address the event is about, when the provider names one. */
  recipient?: string;
  /** The link of a `clicked` event. */
  url?: string;
  /** The remote answer of a `bounced` event. */
  reason?: string;
  /** The provider's id of the event or delivery. Use it to drop repeats. */
  eventId?: string;
  /** The provider payload of the event. */
  providerMetadata?: Record<string, unknown>;
}

export type InboundHeaders = Headers | Record<string, string | string[] | undefined>;

/**
 * Checks the signature of one webhook request and gives its events. It gets the raw body bytes,
 * never a parsed and re-serialised body.
 */
export type MailInboundVerifier = (rawBody: Uint8Array, headers: InboundHeaders, now: Date) => NormalizedEvent[] | Promise<NormalizedEvent[]>;

/** @deprecated Use `MailInboundVerifier`. `InboundVerifier` names the webhooks type. This alias goes in the next release. */
export type InboundVerifier = MailInboundVerifier;

/** A header value, case-insensitive. The first value of a list. */
export function header(headers: InboundHeaders, name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

function signatureError(driver: string, reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('mail.inbound.signature', `${driver} webhook: ${reason}`, { cause, context: { driver } });
}

/** Checks a signed Unix timestamp with `checkTimestamp`. A `toleranceSeconds` of 0 checks only the form. */
function checkAge(driver: string, timestamp: string, now: Date, toleranceSeconds: number): void {
  try {
    checkTimestamp(timestamp, now.getTime(), toleranceSeconds > 0 ? toleranceSeconds : Number.POSITIVE_INFINITY);
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code === 'kernel.timestamp.skew') {
      throw new LaunchwrightError('mail.inbound.expired', `${driver} webhook: the timestamp is more than ${toleranceSeconds} s from now`, {
        cause,
        context: { driver, timestamp },
      });
    }
    throw signatureError(driver, 'the timestamp is not a number', cause);
  }
}

function json(driver: string, raw: Uint8Array): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(raw).toString('utf8'));
  } catch (cause) {
    throw new LaunchwrightError('mail.inbound.payload', `${driver} webhook: the body is not JSON`, { cause, context: { driver } });
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LaunchwrightError('mail.inbound.payload', `${driver} webhook: the body is not a JSON object`, { context: { driver } });
  }
  return value as Record<string, unknown>;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function obj(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Mailgun webhooks (JSON). The signature is the hex HMAC-SHA256 of `timestamp + token` with the
 * HTTP webhook signing key. Event `failed` with severity `permanent` is `bounced`; a temporary
 * failure gives no event.
 */
export function mailgunVerifier(cfg: { signingKey: string; toleranceSeconds: number }): MailInboundVerifier {
  return (raw, _headers, now) => {
    const body = json('mailgun', raw);
    const sig = obj(body.signature);
    const timestamp = str(sig.timestamp) ?? (typeof sig.timestamp === 'number' ? String(sig.timestamp) : undefined);
    const token = str(sig.token);
    const signature = str(sig.signature);
    if (!timestamp || !token || !signature) throw signatureError('mailgun', 'the signature object is missing');
    const expected = hmacHex(cfg.signingKey, timestamp + token);
    if (!safeEqual(expected, signature.toLowerCase())) throw signatureError('mailgun', 'the signature does not match');
    checkAge('mailgun', timestamp, now, cfg.toleranceSeconds);

    const data = obj(body['event-data']);
    const event = str(data.event);
    let type: MailEventType | undefined;
    if (event === 'delivered' || event === 'complained' || event === 'opened' || event === 'clicked') type = event;
    else if (event === 'failed' && data.severity === 'permanent') type = 'bounced';
    if (!type) return [];
    const messageId = str(obj(obj(data.message).headers)['message-id']);
    if (!messageId) throw new LaunchwrightError('mail.inbound.payload', 'mailgun webhook: event-data.message.headers.message-id is missing', { context: { driver: 'mailgun' } });
    const status = obj(data['delivery-status']);
    const reason = str(status.description) ?? str(status.message) ?? str(data.reason);
    const at = typeof data.timestamp === 'number' ? new Date(data.timestamp * 1000) : now;
    return [
      {
        type,
        messageId: messageId.replace(/^<(.*)>$/, '$1'),
        at,
        driver: 'mailgun',
        ...(str(data.recipient) ? { recipient: str(data.recipient)! } : {}),
        ...(type === 'clicked' && str(data.url) ? { url: str(data.url)! } : {}),
        ...(type === 'bounced' && reason ? { reason } : {}),
        ...(str(data.id) ? { eventId: str(data.id)! } : {}),
        providerMetadata: data,
      },
    ];
  };
}

const RESEND_TYPES: Record<string, MailEventType> = {
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.opened': 'opened',
  'email.clicked': 'clicked',
};

/**
 * Resend webhooks, signed by Svix: headers `svix-id`, `svix-timestamp`, `svix-signature`. Each
 * `v1,<base64>` entry of `svix-signature` is a candidate HMAC-SHA256 of `<id>.<timestamp>.<raw body>`
 * keyed with the base64 part of the `whsec_` secret.
 */
export function resendVerifier(cfg: { secret: string; toleranceSeconds: number }): MailInboundVerifier {
  const key = Buffer.from(cfg.secret.replace(/^whsec_/, ''), 'base64');
  return (raw, headers, now) => {
    const id = header(headers, 'svix-id');
    const timestamp = header(headers, 'svix-timestamp');
    const signatures = header(headers, 'svix-signature');
    if (!id || !timestamp || !signatures) throw signatureError('resend', 'a svix-id, svix-timestamp or svix-signature header is missing');
    const expected = hmacBase64(key, [`${id}.${timestamp}.`, raw]);
    const ok = (parseSignatureHeader(signatures).get('v1') ?? []).some((sig) => safeEqual(expected, sig));
    if (!ok) throw signatureError('resend', 'no v1 signature matches');
    checkAge('resend', timestamp, now, cfg.toleranceSeconds);

    const body = json('resend', raw);
    const type = RESEND_TYPES[str(body.type) ?? ''];
    if (!type) return [];
    const data = obj(body.data);
    const messageId = str(data.email_id);
    if (!messageId) throw new LaunchwrightError('mail.inbound.payload', 'resend webhook: data.email_id is missing', { context: { driver: 'resend' } });
    const to = Array.isArray(data.to) ? data.to.filter((a): a is string => typeof a === 'string') : [];
    const created = str(body.created_at) ?? str(data.created_at);
    const url = str(obj(data.click).link);
    const reason = str(obj(data.bounce).message);
    return [
      {
        type,
        messageId,
        at: created ? new Date(created) : now,
        driver: 'resend',
        ...(to.length === 1 ? { recipient: to[0]! } : {}),
        ...(type === 'clicked' && url ? { url } : {}),
        ...(type === 'bounced' && reason ? { reason } : {}),
        eventId: id,
        providerMetadata: body,
      },
    ];
  };
}

const RAPIDMAIL_TYPES: Record<string, MailEventType> = RESEND_TYPES;

/**
 * rapidmail.work webhook endpoints: header `Rapidmail-Signature: t=<unix seconds>,v1=<hex>`, where
 * `v1` is the hex HMAC-SHA256 of `<t>.<raw body>` keyed with the whole `whsec_` secret. The body is
 * `{ event, delivery, at, email }`; `email.id` is the id that `POST /v1/emails` gave.
 */
export function rapidmailVerifier(cfg: { secret: string; toleranceSeconds: number }): MailInboundVerifier {
  return (raw, headers, now) => {
    const value = header(headers, 'rapidmail-signature');
    if (!value) throw signatureError('rapidmail', 'the Rapidmail-Signature header is missing');
    const entries = parseSignatureHeader(value);
    const t = entries.get('t')?.[0];
    const candidates = (entries.get('v1') ?? []).map((v) => v.toLowerCase());
    if (!t || !/^\d{1,12}$/.test(t) || candidates.length === 0) throw signatureError('rapidmail', 'the Rapidmail-Signature header has no t and v1');
    const expected = hmacHex(cfg.secret, [`${t}.`, raw]);
    if (!candidates.some((c) => safeEqual(expected, c))) throw signatureError('rapidmail', 'the signature does not match');
    checkAge('rapidmail', t, now, cfg.toleranceSeconds);

    const body = json('rapidmail', raw);
    const type = RAPIDMAIL_TYPES[str(body.event) ?? ''];
    if (!type) return [];
    const email = obj(body.email);
    const messageId = str(email.id);
    if (!messageId) throw new LaunchwrightError('mail.inbound.payload', 'rapidmail webhook: email.id is missing', { context: { driver: 'rapidmail' } });
    const at = str(body.at);
    return [
      {
        type,
        messageId,
        at: at ? new Date(at) : now,
        driver: 'rapidmail',
        ...(str(email.recipient) ? { recipient: str(email.recipient)! } : {}),
        ...(type === 'clicked' && str(email.url) ? { url: str(email.url)! } : {}),
        ...(type === 'bounced' && str(email.reason) ? { reason: str(email.reason)! } : {}),
        ...(str(body.delivery) ? { eventId: str(body.delivery)! } : {}),
        providerMetadata: body,
      },
    ];
  };
}

/**
 * Checks provider webhooks and gives normalized events: `verify(driver, rawBody, headers)`.
 * Built in: `mailgun`, `resend`, `rapidmail`, each with its secret in config `mail.inbound.<driver>`.
 * A project adds a provider with `extend(name, verifier)`.
 */
export class MailInbound {
  private readonly verifiers = new Map<string, MailInboundVerifier>();

  constructor(
    config: MailInboundConfig,
    private readonly now: () => Date = () => systemClock.date(),
  ) {
    if (config.mailgun) this.verifiers.set('mailgun', mailgunVerifier(config.mailgun));
    if (config.resend) this.verifiers.set('resend', resendVerifier(config.resend));
    if (config.rapidmail) this.verifiers.set('rapidmail', rapidmailVerifier(config.rapidmail));
  }

  /** Adds or replaces the verifier of a provider. */
  extend(driver: string, verifier: MailInboundVerifier): this {
    this.verifiers.set(driver, verifier);
    return this;
  }

  /** The providers with a verifier. */
  drivers(): string[] {
    return [...this.verifiers.keys()].sort();
  }

  /**
   * Checks the signature of one webhook request and gives its events, in provider order.
   * `rawBody` must be the bytes as received. Throws `mail.inbound.unconfigured` (no verifier or
   * secret), `mail.inbound.signature`, `mail.inbound.expired` or `mail.inbound.payload`.
   */
  async verify(driver: string, rawBody: string | Uint8Array, headers: InboundHeaders): Promise<NormalizedEvent[]> {
    const verifier = this.verifiers.get(driver);
    if (!verifier) {
      throw new LaunchwrightError('mail.inbound.unconfigured', `No webhook verifier for "${driver}". Set config mail.inbound.${driver}.`, {
        context: { driver, key: `mail.inbound.${driver}` },
      });
    }
    if (typeof rawBody !== 'string' && !(rawBody instanceof Uint8Array)) {
      throw new LaunchwrightError('mail.inbound.payload', `${driver} webhook: give the raw body as a string or bytes, not a parsed object`, {
        context: { driver },
      });
    }
    const raw = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
    return verifier(raw, headers, this.now());
  }
}
