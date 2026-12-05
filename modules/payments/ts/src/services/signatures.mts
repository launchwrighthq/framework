// HMAC helpers of the webhook checks, on the kernel crypto kit. Every compare goes
// through `safeEqual`.
import { checkTimestamp, hmacBase64, hmacHex, parseSignatureHeader, safeEqual } from '@launchwrighthq/kernel/crypto';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { signatureError } from '../drivers/payment/contract.mts';

type Part = string | Uint8Array;

/** True when `given` (hex) is the HMAC of the parts. A value that is not 64 hex digits is false. */
export function hexMatches(key: string | Uint8Array, parts: Part[], given: string): boolean {
  if (!/^[0-9a-fA-F]{64}$/.test(given)) return false;
  return safeEqual(hmacHex(key, parts), given.toLowerCase());
}

/** True when `given` (base64) is the HMAC of the parts. */
export function base64Matches(key: string | Uint8Array, parts: Part[], given: string): boolean {
  return safeEqual(hmacBase64(key, parts), given);
}

/** The SHA-256 of the raw body, as hex. The id of an event whose provider gives none. */
export function bodyDigest(raw: Uint8Array): string {
  return sha256(raw);
}

/** The `t` value and the `v1` values of a `t=<t>,v1=<sig>` header. `t` is '' when it is missing. */
export function timedSignatures(value: string): { t: string; v1: string[] } {
  const entries = parseSignatureHeader(value);
  return { t: entries.get('t')?.[0] ?? '', v1: entries.get('v1') ?? [] };
}

/**
 * Checks a signed timestamp (Unix seconds or milliseconds) against `now` with `checkTimestamp`.
 * Throws `payments.webhook.signature` of `driver` with `reason` and the kernel error as the cause.
 */
export function requireFresh(driver: string, timestamp: string, now: Date, toleranceSec: number, reason: string): void {
  try {
    checkTimestamp(timestamp, now.getTime(), toleranceSec);
  } catch (cause) {
    throw signatureError(driver, reason, cause);
  }
}
