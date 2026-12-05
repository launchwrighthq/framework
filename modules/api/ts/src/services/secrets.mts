// Random secrets and hashes of keys, codes and tokens.
import { createHash, randomBytes } from 'node:crypto';
import { sha256 } from '@launchwrighthq/kernel/fs';

/** The hex SHA-256 of a text. */
export const sha256Hex: (text: string) => string = sha256;

/** The PKCE S256 challenge of a verifier: base64url SHA-256 without padding (RFC 7636 section 4.2). */
export function s256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/** `bytes` random bytes as base64url text. */
export function randomText(bytes: number): string {
  return randomBytes(bytes).toString('base64url');
}

const ALPHABETS = {
  base62: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
  base64url: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
} as const;

/** The character class of an alphabet, for a regular expression. */
export const ALPHABET_CLASS = { base62: '[A-Za-z0-9]', base64url: '[A-Za-z0-9_-]' } as const;

/**
 * `length` random characters of the alphabet. A byte that would bias the choice is dropped, so
 * each character is uniform.
 */
export function randomChars(length: number, alphabet: keyof typeof ALPHABETS): string {
  const chars = ALPHABETS[alphabet];
  const limit = 256 - (256 % chars.length);
  let out = '';
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte < limit) out += chars[byte % chars.length];
      if (out.length === length) break;
    }
  }
  return out;
}

/** JSON with sorted object keys, so two equal inputs give the same text. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  });
}
