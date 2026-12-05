// TOTP (RFC 6238: HMAC-SHA1, 6 digits, 30-second steps, one step of drift each way) and recovery
// codes. Pure functions: the TOTP service stores the last matched step, so a code works once.
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';
import { sha256Hex } from './crypto.mts';

export const STEP_SECONDS = 30;
export const DIGITS = 6;
/** Steps of clock drift accepted each way. */
export const DRIFT = 1;
/** 20 bytes: the RFC 4226 secret length for SHA-1. */
const SECRET_BYTES = 20;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 without padding: the form that authenticator apps take. */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new LaunchwrightError('auth.totp.secret', 'The TOTP secret is not base32');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret, base32. */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(SECRET_BYTES));
}

/** The 30-second step of a moment in milliseconds. */
export function stepAt(ms: number): number {
  return Math.floor(ms / 1000 / STEP_SECONDS);
}

/** The code of one step: RFC 4226 HOTP with the step as the counter. */
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(binary).padStart(DIGITS, '0');
}

/**
 * The step that a code matches within the drift, or null. A step at or before `lastStep` is
 * refused, so a used code, or an older one, never works again.
 */
export function matchTotp(secret: string, code: string, nowMs: number, lastStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepAt(nowMs);
  let found: number | null = null;
  for (let step = now - DRIFT; step <= now + DRIFT; step++) {
    if (lastStep !== null && step <= lastStep) continue;
    // Check every step, so the time does not tell which step matched.
    if (safeEqual(codeAt(secret, step), code) && found === null) found = step;
  }
  return found;
}

/** The `otpauth://` URI that an authenticator app scans. */
export function otpauthUri(secret: string, issuer: string, account: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** Crockford base32: no I, L, O or U. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_CODE_COUNT = 10;

/** One recovery code: 10 Crockford characters (50 bits), shown as `XXXXX-XXXXX`. */
export function newRecoveryCode(): string {
  let out = '';
  for (let i = 0; i < 10; i++) out += CROCKFORD[randomInt(0, 32)];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

/** The normal form of a typed recovery code, or null: upper case, no dash or space, O read as 0, I and L as 1. */
export function normalRecoveryCode(text: string): string | null {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== 10) return null;
  for (const char of clean) if (!CROCKFORD.includes(char)) return null;
  return clean;
}

/** The stored form of a recovery code: SHA-256 hex of its normal form. */
export function recoveryCodeHash(normal: string): string {
  return sha256Hex(normal);
}
