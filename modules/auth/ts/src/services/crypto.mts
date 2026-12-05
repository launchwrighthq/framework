// Token, hash and signature helpers of `auth`. Every compare of a secret value uses `safeEqual`.
import { createHmac, randomBytes } from 'node:crypto';
import { safeEqual } from '@launchwrighthq/kernel/crypto';

export { hmacHex } from '@launchwrighthq/kernel/crypto';
/** SHA-256 hex. The stored form of a session token, a link token and a recovery code. */
export { sha256 as sha256Hex } from '@launchwrighthq/kernel/fs';

/** A new random token: `bytes` random bytes as base64url without padding. Sessions use 32 bytes. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** `value` plus `.` plus its HMAC under `secret`, base64url. The value must not hold a `.` at the end. */
export function signValue(secret: string, value: string): string {
  return `${value}.${createHmac('sha256', secret).update(value, 'utf8').digest('base64url')}`;
}

/** The value of a `signValue` output, or null when the signature does not match. */
export function verifySigned(secret: string, signed: string): string | null {
  const dot = signed.lastIndexOf('.');
  if (dot <= 0) return null;
  const value = signed.slice(0, dot);
  const expected = createHmac('sha256', secret).update(value, 'utf8').digest('base64url');
  return safeEqual(signed.slice(dot + 1), expected) ? value : null;
}

/** An email in its stored form: trimmed and lower case. */
export function normalEmail(email: string): string {
  return email.trim().toLowerCase();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** True for a plausible address of at most 254 characters. */
export function isEmail(email: string): boolean {
  return email.length <= 254 && EMAIL.test(email);
}
