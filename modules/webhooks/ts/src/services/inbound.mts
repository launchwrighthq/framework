// Inbound webhook checks: every check uses the raw body bytes and `safeEqual`,
// on the kernel crypto kit.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import { checkTimestamp as checkSigned, hmacBase64, hmacHex, parseSignatureHeader, safeEqual } from '@launchwrighthq/kernel/crypto';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { dedupeInbound } from '@launchwrighthq/queue';
import { DELIVERY_HEADER, DELIVERY_ID, SIGNATURE_HEADER, SIGNATURE_VERSION, signLw } from './signature.mts';

/** Request headers: a `Headers` object or a plain object such as Node's `IncomingHttpHeaders`. */
export type HeaderInput = Headers | Record<string, string | string[] | undefined>;

/** What a verifier gets. `nowSec` is the current time in Unix seconds. */
export interface VerifyInput {
  body: Uint8Array;
  headers: Headers;
  nowSec: number;
}

/** Why a check failed. Each reason is one error code `webhooks.inbound.<reason>`. */
export type VerifyFailure = 'header' | 'timestamp' | 'signature';

/**
 * What a check gave. `id` is the message id of the headers, a label. `dedupeKey` is a value that
 * the signature covers: an attacker who replays a signed request with another id header cannot
 * change it. `receiveInbound` dedupes on `dedupeKey`, never on `id`.
 */
export type VerifyOutcome =
  | { ok: true; id?: string | undefined; timestamp?: number | undefined; dedupeKey?: string | undefined }
  | { ok: false; reason: VerifyFailure; message: string };

/** A signature scheme. `lwSignature`, `hmacSha256`, `hmacSha256Hex` and `standardWebhooks` are the built-in ones. */
export interface InboundVerifier {
  readonly name: string;
  verify(input: VerifyInput): VerifyOutcome;
}

/** A body that passed its check. */
export interface VerifiedInbound {
  /** The message id from the headers, when the scheme has one. A label: dedupe on `dedupeKey`. */
  readonly id: string | undefined;
  /** The signed timestamp in Unix seconds, when the scheme has one. */
  readonly timestamp: number | undefined;
  /** A key that the signature covers, for `dedupeInbound`. Undefined when the scheme gives none. */
  readonly dedupeKey: string | undefined;
  /** The raw bytes that the check used. */
  readonly body: Uint8Array;
  /** The body as UTF-8 text. */
  text(): string;
  /** The body parsed as JSON. Parse it only after the check, never before. */
  json<T = unknown>(): T;
}

/** The default timestamp tolerance: 5 minutes before or after the current time. */
export const DEFAULT_TOLERANCE_SEC = 300;

/** Standard base64 with its padding: groups of 4 characters, `=` only at the end. */
const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function toHeaders(input: HeaderInput): Headers {
  if (input instanceof Headers) return input;
  const out = new Headers();
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue;
    out.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  return out;
}

function fail(reason: VerifyFailure, message: string): VerifyOutcome {
  return { ok: false, reason, message };
}

/** A signed timestamp within `toleranceSec` of `nowSec`, in Unix seconds, or a `timestamp` failure. */
function timestampOutcome(raw: string, nowSec: number, toleranceSec: number): number | VerifyOutcome {
  try {
    return checkSigned(raw, nowSec * 1000, toleranceSec);
  } catch (error) {
    return fail('timestamp', messageOf(error));
  }
}

/**
 * Checks a webhook body against its signature headers and returns the verified body. The body must
 * be the raw request bytes (`new Uint8Array(await req.arrayBuffer())`): a body that was parsed and
 * serialised again has other bytes and fails. Throws `LaunchwrightError` with code
 * `webhooks.inbound.body`, `webhooks.inbound.header`, `webhooks.inbound.timestamp` or
 * `webhooks.inbound.signature`. The error never holds a secret or a signature value.
 */
export function verifyInbound(rawBody: Uint8Array, headers: HeaderInput, verifier: InboundVerifier, opts: { now?: Date | number } = {}): VerifiedInbound {
  if (!(rawBody instanceof Uint8Array)) {
    throw new LaunchwrightError('webhooks.inbound.body', 'verifyInbound needs the raw body bytes as a Uint8Array, not a string or a parsed object.', {
      context: { verifier: verifier.name, type: typeof rawBody },
    });
  }
  const now = opts.now === undefined ? systemClock.now() : typeof opts.now === 'number' ? opts.now : opts.now.getTime();
  const outcome = verifier.verify({ body: rawBody, headers: toHeaders(headers), nowSec: Math.floor(now / 1000) });
  if (!outcome.ok) {
    throw new LaunchwrightError(`webhooks.inbound.${outcome.reason}`, `The webhook check "${verifier.name}" failed: ${outcome.message}.`, {
      context: { verifier: verifier.name, reason: outcome.reason },
    });
  }
  const body = rawBody;
  return {
    id: outcome.id,
    timestamp: outcome.timestamp,
    dedupeKey: outcome.dedupeKey,
    body,
    text: () => new TextDecoder().decode(body),
    json: <T,>() => JSON.parse(new TextDecoder().decode(body)) as T,
  };
}

/**
 * The receiver side of `Lw-Signature: t=<unix>,v2=<hex>`. The signed string is
 * `<t>.<Lw-Delivery>.<body>`, so the id and the dedupe key are the signed `Lw-Delivery`. More than
 * one `v2` entry is allowed; one match is enough. A header with only `v1` entries (the old scheme,
 * which signed no delivery id) fails with `webhooks.inbound.header`.
 */
export function lwSignature(secret: string, toleranceSec: number = DEFAULT_TOLERANCE_SEC): InboundVerifier {
  return {
    name: 'lw-signature',
    verify({ body, headers, nowSec }) {
      const header = headers.get(SIGNATURE_HEADER);
      if (header === null) return fail('header', `the ${SIGNATURE_HEADER} header is missing`);
      const entries = parseSignatureHeader(header);
      const t = entries.get('t')?.[0];
      const old = entries.has('v1');
      const sigs = (entries.get(SIGNATURE_VERSION) ?? []).map((s) => s.toLowerCase());
      if (sigs.length === 0 && old) {
        return fail('header', `the ${SIGNATURE_HEADER} header has only v1 entries, which sign no delivery id; the sender must sign ${SIGNATURE_VERSION}`);
      }
      if (t === undefined || sigs.length === 0) return fail('header', `the ${SIGNATURE_HEADER} header has no t= or no ${SIGNATURE_VERSION}= part`);
      const deliveryId = headers.get(DELIVERY_HEADER);
      if (deliveryId === null || !DELIVERY_ID.test(deliveryId)) {
        return fail('header', `the ${DELIVERY_HEADER} header is missing or is not 1 to 128 letters, digits, "_" or "-"`);
      }
      const timestamp = timestampOutcome(t, nowSec, toleranceSec);
      if (typeof timestamp !== 'number') return timestamp;
      const expected = signLw(secret, timestamp, deliveryId, body);
      if (!sigs.some((s) => safeEqual(s, expected))) return fail('signature', `no ${SIGNATURE_VERSION} signature matches the delivery id and the body`);
      return { ok: true, id: deliveryId, timestamp, dedupeKey: deliveryId };
    },
  };
}

/** The dedupe key of a scheme that signs no id: `sha256:` and the hex SHA-256 of the verified signature. */
function signatureKey(signature: string): string {
  return `sha256:${sha256(signature)}`;
}

/**
 * A hex HMAC-SHA256 of the raw body in one header, as GitHub (`X-Hub-Signature-256: sha256=<hex>`)
 * and many other senders use. A `sha256=` prefix is optional. This scheme signs no timestamp and no
 * id, so it has no tolerance check. The dedupe key is the SHA-256 of the verified signature, which
 * the body fixes. The `idHeader` value is only the label `id`: the signature does not cover it.
 */
export function hmacSha256Hex(header: string, secret: string, opts: { idHeader?: string } = {}): InboundVerifier {
  return bodyHmac(header, secret, 'hex', opts.idHeader);
}

/** The encoding of an `hmacSha256` signature: `hex` in any case, or standard base64 with its padding. */
export type HmacEncoding = 'hex' | 'base64';

/** The options of `hmacSha256`. */
export interface HmacSha256Options {
  /** `hex` (default) or `base64`. */
  encoding?: HmacEncoding;
  /** A header whose value becomes the label `id`. The signature does not cover it. */
  idHeader?: string;
}

/**
 * An HMAC-SHA256 of the raw body in one header, in hex or in standard base64. It is
 * `hmacSha256Hex` with a choice of encoding, and it refuses an empty secret, with which anyone can
 * sign: it throws `webhooks.inbound.secret`. The verifier name is `hmac-sha256-<encoding>`.
 */
export function hmacSha256(header: string, secret: string, opts: HmacSha256Options = {}): InboundVerifier {
  if (secret === '') {
    throw new LaunchwrightError('webhooks.inbound.secret', `The HMAC secret of the ${header} check is empty. Set the shared secret of the sender.`, {
      context: { header },
    });
  }
  return bodyHmac(header, secret, opts.encoding ?? 'hex', opts.idHeader);
}

function bodyHmac(header: string, secret: string, encoding: HmacEncoding, idHeader: string | undefined): InboundVerifier {
  return {
    name: `hmac-sha256-${encoding}`,
    verify({ body, headers }) {
      const value = headers.get(header);
      if (value === null) return fail('header', `the ${header} header is missing`);
      const signature = value.trim().replace(/^sha256=/i, '');
      const given = encoding === 'hex' ? signature.toLowerCase() : signature;
      const expected = encoding === 'hex' ? hmacHex(secret, body) : hmacBase64(secret, body);
      if (!safeEqual(given, expected)) return fail('signature', `the ${header} signature does not match the body`);
      return { ok: true, id: idHeader ? (headers.get(idHeader) ?? undefined) : undefined, dedupeKey: signatureKey(expected) };
    },
  };
}

/**
 * The Standard Webhooks scheme (Svix): headers `webhook-id`, `webhook-timestamp` and
 * `webhook-signature` (or the same with `svix-`). The signature is base64 HMAC-SHA256 of
 * `<id>.<timestamp>.<body>`, keyed with the base64 part of the `whsec_` secret. The signature header
 * holds `v1,<base64>` entries split by spaces; one match is enough.
 */
export function standardWebhooks(secret: string, toleranceSec: number = DEFAULT_TOLERANCE_SEC): InboundVerifier {
  const encoded = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  // Buffer.from skips a bad character and a missing pad, so a strict check first, as Python has.
  if (!STRICT_BASE64.test(encoded)) {
    throw new LaunchwrightError('webhooks.inbound.secret', 'The Standard Webhooks secret is not base64. Use the whsec_<base64> value of the sender.');
  }
  const key = Buffer.from(encoded, 'base64');
  if (key.length === 0) {
    throw new LaunchwrightError('webhooks.inbound.secret', 'The Standard Webhooks secret is empty. Use the whsec_<base64> value of the sender.');
  }
  return {
    name: 'standard-webhooks',
    verify({ body, headers, nowSec }) {
      const get = (name: string) => headers.get(`webhook-${name}`) ?? headers.get(`svix-${name}`);
      const id = get('id');
      const ts = get('timestamp');
      const sig = get('signature');
      if (id === null || ts === null || sig === null) return fail('header', 'a webhook-id, webhook-timestamp or webhook-signature header is missing');
      const timestamp = timestampOutcome(ts, nowSec, toleranceSec);
      if (typeof timestamp !== 'number') return timestamp;
      const expected = hmacBase64(key, [`${id}.${ts}.`, body]);
      const given = parseSignatureHeader(sig).get('v1') ?? [];
      if (given.length === 0) return fail('header', 'the webhook-signature header has no v1 entry');
      if (!given.some((g) => safeEqual(g, expected))) return fail('signature', 'no v1 signature matches the body');
      return { ok: true, id, timestamp, dedupeKey: id };
    },
  };
}

/** A verified body and whether its id was seen before. */
export interface ReceivedInbound extends VerifiedInbound {
  readonly dedupeKey: string;
  /** True when `dedupeInbound` saw this source and dedupe key before. Answer 2xx and do nothing. */
  readonly duplicate: boolean;
}

/**
 * `verifyInbound`, then `dedupeInbound(db, source, dedupeKey)`. The key is a value that the
 * signature covers, so a replay with another id header is still a duplicate. Pass the transaction
 * of the handler as `db`, so a rolled-back handler does not mark the key as seen. Throws
 * `webhooks.inbound.id` when the verifier gives no dedupe key.
 */
export async function receiveInbound(
  db: Db,
  source: string,
  rawBody: Uint8Array,
  headers: HeaderInput,
  verifier: InboundVerifier,
  opts: { now?: Date | number } = {},
): Promise<ReceivedInbound> {
  const verified = verifyInbound(rawBody, headers, verifier, opts);
  const key = verified.dedupeKey;
  if (key === undefined || key === '') {
    throw new LaunchwrightError('webhooks.inbound.id', `The webhook check "${verifier.name}" gave no dedupe key that its signature covers, so the receipt cannot be deduped.`, {
      context: { verifier: verifier.name, source },
    });
  }
  const first = await dedupeInbound(db, source, key);
  return { ...verified, dedupeKey: key, duplicate: !first };
}
