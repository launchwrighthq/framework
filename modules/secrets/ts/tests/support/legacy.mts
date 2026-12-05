// Foreign sealed values in the two legacy layouts: AES-256-GCM, a 12-byte IV,
// each part base64url, no AAD. Only the part order differs.
import { createCipheriv } from 'node:crypto';

export const LEGACY_KEY = Buffer.alloc(32, 7);

function encrypt(plain: Buffer, key: Buffer, iv: Buffer): { body: Buffer; tag: Buffer } {
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { body, tag: cipher.getAuthTag() };
}

/** `v1.<iv>.<tag>.<ciphertext>`. */
export function sealIvTagBody(plain: string | Buffer, key = LEGACY_KEY, iv = Buffer.alloc(12, 3)): string {
  const { body, tag } = encrypt(Buffer.isBuffer(plain) ? plain : Buffer.from(plain, 'utf8'), key, iv);
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), body.toString('base64url')].join('.');
}

/** `v1.<nonce>.<ciphertext>.<tag>`. */
export function sealNonceBodyTag(plain: string, key = LEGACY_KEY, iv = Buffer.alloc(12, 4)): string {
  const { body, tag } = encrypt(Buffer.from(plain, 'utf8'), key, iv);
  return ['v1', iv.toString('base64url'), body.toString('base64url'), tag.toString('base64url')].join('.');
}
