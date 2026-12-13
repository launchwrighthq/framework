// The `Lw-Signature` scheme of outbound webhooks. The receiver side is `lwSignature`.
import { randomBytes } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { hmacHex } from '@launchwrighthq/kernel/crypto';
import type { WebhookSigner } from '../config.mts';

/**
 * `Lw-Signature: t=<unix seconds>,v2=<hex HMAC-SHA256 of "<t>.<delivery id>.<body>">`. The
 * signature covers the delivery id, so a receiver can dedupe on `Lw-Delivery`.
 */
export const SIGNATURE_HEADER = 'Lw-Signature';
/** The event name, for example `order.paid`. */
export const EVENT_HEADER = 'Lw-Event';
/** The delivery id. Retries and a resend of one delivery send the same id. The signature covers it. */
export const DELIVERY_HEADER = 'Lw-Delivery';
/** The entry name of the current scheme version in `Lw-Signature`. `v1` signed no delivery id and is refused. */
export const SIGNATURE_VERSION = 'v2';
/** A delivery id: 1 to 128 letters, digits, `_` or `-`. It holds no `.`, so the signed string has one reading. */
export const DELIVERY_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The default prefix of a signing secret (`webhooks.secretPrefix`). */
export const SECRET_PREFIX = 'lwsec_';

/** A new signing secret: `prefix` and 32 random bytes as base64url. The HMAC key is the whole string as UTF-8. */
export function generateSecret(prefix: string = SECRET_PREFIX): string {
  return prefix + randomBytes(32).toString('base64url');
}

/**
 * The hex HMAC-SHA256 of `<timestampSec>.<deliveryId>.` followed by the body bytes, keyed with the
 * secret as UTF-8. A string body is signed as its UTF-8 bytes. Throws `webhooks.signature.delivery`
 * for a delivery id outside `DELIVERY_ID`.
 */
export function signLw(secret: string, timestampSec: number, deliveryId: string, body: string | Uint8Array): string {
  if (!DELIVERY_ID.test(deliveryId)) {
    throw new LaunchwrightError('webhooks.signature.delivery', 'A delivery id is 1 to 128 letters, digits, "_" or "-".', { context: { length: deliveryId.length } });
  }
  return hmacHex(secret, [`${timestampSec}.${deliveryId}.`, body]);
}

/** The value of `Lw-Signature` for one attempt. */
export function lwSignatureHeader(secret: string, timestampSec: number, deliveryId: string, body: string | Uint8Array): string {
  return `t=${timestampSec},${SIGNATURE_VERSION}=${signLw(secret, timestampSec, deliveryId, body)}`;
}

/**
 * The signature header value of a configured signer: `t=<t>,<version>=<hex HMAC-SHA256>`. The
 * HMAC covers `<t>.<delivery id>.<body>` (`t.id.body`) or `<t>.<body>` (`t.body`).
 */
export function signerHeader(signer: Pick<WebhookSigner, 'version' | 'content'>, secret: string, timestampSec: number, deliveryId: string, body: string | Uint8Array): string {
  if (signer.content === 't.id.body') return `t=${timestampSec},${signer.version}=${signLw(secret, timestampSec, deliveryId, body)}`;
  const mac = hmacHex(secret, [`${timestampSec}.`, body]);
  return `t=${timestampSec},${signer.version}=${mac}`;
}
