// Readers for the foreign sealed layouts that an app may hold from before it used SealedBox. Each
// one starts with `v1.` like the framework format, but has four dot parts and no AAD. A reader only
// opens: a migration reads the old value once and seals it again with `lw secrets reseal`.
import { createDecipheriv } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * The foreign layouts. Each part is base64url, AES-256-GCM, a 12-byte IV and a 16-byte tag.
 * - `iv-tag-body`: `v1.<iv>.<tag>.<ciphertext>`.
 * - `nonce-body-tag`: `v1.<nonce>.<ciphertext>.<tag>`.
 */
export const LEGACY_LAYOUTS = ['iv-tag-body', 'nonce-body-tag'] as const;
export type LegacyLayout = (typeof LEGACY_LAYOUTS)[number];

/** How a legacy key is written in config: base64 (or base64url) or hex. */
export const LEGACY_KEY_ENCODINGS = ['base64', 'hex'] as const;
export type LegacyKeyEncoding = (typeof LEGACY_KEY_ENCODINGS)[number];

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const PART = /^[A-Za-z0-9_-]*$/;

/** True for a `v1.` value with four dot parts: a foreign layout, never the SealedBox format. */
export function isForeignSealed(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts[0] === 'v1' && parts.slice(1).every((p) => PART.test(p));
}

function legacyError(name: string, reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('secrets.legacy.open', `cannot open the ${name} legacy value: ${reason}`, {
    ...(cause !== undefined ? { cause } : {}),
    context: { legacy: name },
  });
}

/** The 32 key bytes of a legacy key in config. A wrong length throws `secrets.legacy.key`. */
export function legacyKeyBytes(text: string, encoding: LegacyKeyEncoding, name: string): Buffer {
  const trimmed = text.trim();
  const bytes = encoding === 'hex' ? (/^[0-9a-fA-F]*$/.test(trimmed) ? Buffer.from(trimmed, 'hex') : Buffer.alloc(0)) : Buffer.from(trimmed, 'base64');
  if (bytes.length !== KEY_BYTES) {
    throw new LaunchwrightError('secrets.legacy.key', `the key of legacy ${name} must be ${KEY_BYTES} bytes as ${encoding}, it is ${bytes.length}`, {
      context: { key: `secrets.legacy.${name}.key` },
    });
  }
  return bytes;
}

/** One configured legacy reader: a layout and its key. */
export class LegacyBox {
  constructor(
    readonly name: string,
    readonly layout: LegacyLayout,
    private readonly key: Buffer,
  ) {
    if (key.length !== KEY_BYTES) throw new LaunchwrightError('secrets.legacy.key', `the key of legacy ${name} must be ${KEY_BYTES} bytes`, { context: { key: `secrets.legacy.${name}.key` } });
  }

  /**
   * The plain bytes of a legacy value. A value that is not a four-part `v1.` value, or that fails
   * the tag (wrong key, wrong layout, a changed byte), throws `secrets.legacy.open`.
   */
  open(value: string): Buffer {
    if (!isForeignSealed(value)) throw legacyError(this.name, 'the value is not a v1. value with four base64url parts');
    const [a, b, c] = value.split('.').slice(1).map((p) => Buffer.from(p, 'base64url')) as [Buffer, Buffer, Buffer];
    const [iv, tag, body] = this.layout === 'iv-tag-body' ? [a, b, c] : [a, c, b];
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw legacyError(this.name, `the ${this.layout} layout needs a 12-byte IV and a 16-byte tag`);
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv, { authTagLength: TAG_BYTES });
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]);
    } catch (cause) {
      throw legacyError(this.name, 'the authentication failed (wrong key, wrong layout or a changed value)', cause);
    }
  }

  /** The plain text of a legacy value, read as UTF-8. */
  openText(value: string): string {
    return this.open(value).toString('utf8');
  }
}

/** The legacy readers of config `secrets.legacy`, by name. */
export type LegacyReaders = Readonly<Record<string, { layout: LegacyLayout; key: string; keyEncoding: LegacyKeyEncoding }>>;

/** The reader `name` of config `secrets.legacy`. An unknown name throws `secrets.legacy.unknown`. */
export function legacyBoxOf(legacy: LegacyReaders, name: string): LegacyBox {
  const cfg = legacy[name];
  if (cfg === undefined) {
    const known = Object.keys(legacy);
    throw new LaunchwrightError('secrets.legacy.unknown', `no legacy reader ${name} in config secrets.legacy${known.length > 0 ? `; known: ${known.join(', ')}` : ''}`, {
      context: { key: `secrets.legacy.${name}` },
    });
  }
  return new LegacyBox(name, cfg.layout, legacyKeyBytes(cfg.key, cfg.keyEncoding, name));
}
