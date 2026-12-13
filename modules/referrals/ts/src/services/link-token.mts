// Link tokens: the prefix of `referrals.link.prefix` and 10 base62 characters. The characters fit
// Telegram's `start` and `startapp` charset, and hold no `__`, the group separator of a payload.
import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const TOKEN_BODY_LENGTH = 10;
/** 248 is the largest multiple of 62 below 256: a byte at or above it is drawn again, so each character is even. */
const BYTE_LIMIT = 248;

/** A new token: `prefix` and 10 base62 characters from the system random source. */
export function mintToken(prefix: string): string {
  let body = '';
  while (body.length < TOKEN_BODY_LENGTH) {
    for (const byte of randomBytes(TOKEN_BODY_LENGTH * 2)) {
      if (byte >= BYTE_LIMIT) continue;
      body += ALPHABET[byte % 62];
      if (body.length === TOKEN_BODY_LENGTH) break;
    }
  }
  return prefix + body;
}

/** The pattern of a token of `prefix`. */
export function tokenPattern(prefix: string): RegExp {
  return new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[0-9A-Za-z]{${TOKEN_BODY_LENGTH}}$`);
}
