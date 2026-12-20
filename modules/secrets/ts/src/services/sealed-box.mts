// Field encryption: AES-256-GCM with a bound AAD, and a blind index for lookups.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';
import { isForeignSealed, type LegacyBox, legacyBoxOf, type LegacyReaders } from './legacy-box.mts';
import { DEFAULT_KEY_ID, isKeyId, type KeyInput, keyBytes, type KeyRing, keyRing, type SealedKeyOptions } from './sealed-keys.mts';

/** The tag of the layout with no key id. Its values open with the key id `default`. */
export const SEALED_PREFIX = 'v1.';
/** The tag of the layout with a key id: `v2.<kid>.` + body. The Python mirror writes and reads both. */
export const KEYED_PREFIX = 'v2.';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const BLOCK_BYTES = 32;
/** The label in front of each block of `deriveBytes`. It keeps the bytes apart from `derive`. */
export const DERIVE_BYTES_LABEL = Buffer.from('launchwright.derive_bytes\0', 'utf8');
const MAX_DERIVED_BYTES = 255 * BLOCK_BYTES;

export type { KeyInput } from './sealed-keys.mts';

/** The options of a sealed box: the keys by id, and the index key of `blindIndex`. */
export interface SealedBoxOptions extends SealedKeyOptions {
  /** Without it, `blindIndex` throws `secrets.sealed.no_index`. */
  indexKey?: KeyInput | undefined;
  /** The readers of config `secrets.legacy` that `openSealedOrLegacy` names. Default: none. */
  legacy?: LegacyReaders | undefined;
}

function openError(reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('secrets.sealed.open', `cannot open the sealed value: ${reason}`, {
    ...(cause !== undefined ? { cause } : {}),
  });
}

/** The key id of a value in a framework layout (`default` for `v1.`), or undefined for any other text. */
export function sealedKeyId(value: string): string | undefined {
  if (isForeignSealed(value)) return undefined;
  if (value.startsWith(SEALED_PREFIX)) return DEFAULT_KEY_ID;
  if (!value.startsWith(KEYED_PREFIX)) return undefined;
  const dot = value.indexOf('.', KEYED_PREFIX.length);
  const id = dot < 0 ? '' : value.slice(KEYED_PREFIX.length, dot);
  return isKeyId(id) ? id : undefined;
}

function prefixOf(id: string): string {
  return id === DEFAULT_KEY_ID ? SEALED_PREFIX : `${KEYED_PREFIX}${id}.`;
}

/**
 * Seals values with AES-256-GCM under the key of `current`. The output is `v2.<kid>.` +
 * base64url(nonce | ciphertext | tag), or `v1.` + the same body for the key id `default`, with a
 * random 12-byte nonce and a 16-byte tag. `open` picks the key by the id of the value. The AAD
 * binds a value to its context (for example `users.email:<id>`), so a value copied to another row
 * does not open. `blindIndex` is an HMAC-SHA256 with a separate key, for equality lookups.
 */
export class SealedBox {
  private readonly ring: KeyRing;
  private readonly indexKey: Buffer | undefined;
  private readonly legacy: LegacyReaders;
  private readonly legacyBoxes = new Map<string, LegacyBox>();

  constructor(opts: SealedBoxOptions) {
    this.ring = keyRing(opts);
    this.legacy = opts.legacy ?? {};
    this.indexKey = opts.indexKey === undefined ? undefined : keyBytes(opts.indexKey, 'indexKey');
    for (const key of this.ring.keys.values()) {
      if (this.indexKey !== undefined && safeEqual(key, this.indexKey)) {
        throw new LaunchwrightError('secrets.sealed.key', 'the indexKey must differ from each key', { context: { key: 'indexKey' } });
      }
    }
  }

  /** A new random 32-byte key as base64, for a config value. */
  static generateKey(): string {
    return randomBytes(KEY_BYTES).toString('base64');
  }

  /** The key id that `seal` writes. */
  get currentKeyId(): string {
    return this.ring.current;
  }

  /** True when the value is in a framework layout with the current key id. It does not open the value. */
  isCurrent(sealed: string): boolean {
    return sealedKeyId(sealed) === this.ring.current;
  }

  seal(plain: string, aad: string): string {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key(this.ring.current), nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return prefixOf(this.ring.current) + Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url');
  }

  /**
   * Opens a sealed value with the key of its key id. A wrong AAD, key or a changed byte throws
   * `secrets.sealed.open`, and a key id with no key throws `secrets.sealed.unknown_key`. A foreign
   * `v1.` value with four dot parts throws `secrets.sealed.foreign`, so it never reads as a wrong
   * secret: seal it again with `lw secrets reseal`.
   */
  open(sealed: string, aad: string): string {
    if (isForeignSealed(sealed)) {
      throw new LaunchwrightError(
        'secrets.sealed.foreign',
        'the value has a foreign v1. layout with four dot parts, not the SealedBox format; seal it again with lw secrets reseal',
      );
    }
    const id = sealedKeyId(sealed);
    if (id === undefined) throw openError('unknown format');
    const encoded = sealed.slice(sealed.startsWith(SEALED_PREFIX) ? SEALED_PREFIX.length : `${KEYED_PREFIX}${id}.`.length);
    if (!/^[A-Za-z0-9_-]*$/.test(encoded)) throw openError('the body is not base64url');
    const raw = Buffer.from(encoded, 'base64url');
    if (raw.length < NONCE_BYTES + TAG_BYTES) throw openError('the value is too short');
    const nonce = raw.subarray(0, NONCE_BYTES);
    const tag = raw.subarray(raw.length - TAG_BYTES);
    const body = raw.subarray(NONCE_BYTES, raw.length - TAG_BYTES);
    const key = this.key(id);
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch (cause) {
      throw openError('the authentication failed (wrong key, wrong AAD or a changed value)', cause);
    }
  }

  /**
   * Opens a value in a framework layout with `open` under `aad`, or a foreign `v1.` value with the
   * legacy reader `legacyName`, read as UTF-8. A foreign value has no AAD. The reader name is
   * checked only for a foreign value: an unknown one throws `secrets.legacy.unknown`.
   */
  openSealedOrLegacy(value: string, aad: string, legacyName: string): string {
    if (!isForeignSealed(value)) return this.open(value, aad);
    let reader = this.legacyBoxes.get(legacyName);
    if (reader === undefined) {
      reader = legacyBoxOf(this.legacy, legacyName);
      this.legacyBoxes.set(legacyName, reader);
    }
    return reader.openText(value);
  }

  /** HMAC-SHA256 of the value with the index key, as lower-case hex. */
  blindIndex(value: string): string {
    if (this.indexKey === undefined) {
      throw new LaunchwrightError('secrets.sealed.no_index', 'the sealed box has no blind index key; set secrets.sealed.indexKey');
    }
    return createHmac('sha256', this.indexKey).update(value, 'utf8').digest('hex');
  }

  /**
   * A deterministic secret of `length` characters for `subject`, from the key of `deriveKey`. The Python
   * `SealedBox.derive` gives the same text. Block i of the stream is
   * HMAC-SHA256(key, UTF-8(subject) | uint32_be(i)). A byte below the largest multiple of the
   * alphabet size that fits in 256 selects `alphabet[byte % size]`; a larger byte is skipped, so
   * each character is equally likely. The stream is cut into candidates of `length` characters,
   * and the first one that holds one character of each group in `classes` is the secret.
   *
   * Start `subject` with a domain label (`smtp:<host>`), so two uses of the key never give the
   * same secret. Throws `secrets.sealed.derive` for a bad argument. Never log the result.
   */
  derive(subject: string, alphabet: string, length: number, opts: { classes?: readonly string[] } = {}): string {
    const chars = Array.from(alphabet);
    const classes = (opts.classes ?? []).map((group) => Array.from(group));
    if (subject === '') throw deriveError('the subject is empty');
    if (new Set(chars).size !== chars.length || chars.length < 2 || chars.length > 256) throw deriveError('the alphabet must hold 2 to 256 different characters');
    if (!Number.isInteger(length) || length < 1) throw deriveError('the length must be 1 or more');
    if (classes.some((group) => group.length === 0 || group.some((c) => !chars.includes(c)))) throw deriveError('each class must be a non-empty part of the alphabet');
    if (classes.length > length) throw deriveError('the length is too short to hold each class');
    const limit = chars.length * Math.floor(256 / chars.length);
    const message = Buffer.from(subject, 'utf8');
    const key = this.key(this.ring.derive);
    let counter = 0;
    let pending: string[] = [];
    for (;;) {
      const index = Buffer.alloc(4);
      index.writeUInt32BE(counter++);
      for (const byte of createHmac('sha256', key).update(Buffer.concat([message, index])).digest()) {
        if (byte >= limit) continue;
        pending.push(chars[byte % chars.length] as string);
        if (pending.length < length) continue;
        const candidate = pending;
        pending = [];
        if (classes.every((group) => candidate.some((c) => group.includes(c)))) return candidate.join('');
      }
    }
  }

  /**
   * `length` deterministic bytes for `subject`, from the key of `deriveKey`. The Python
   * `SealedBox.derive_bytes` gives the same bytes. Block i is
   * HMAC-SHA256(key, `DERIVE_BYTES_LABEL` | UTF-8(subject) | uint32_be(i)); the blocks are joined
   * and cut to `length`, 1 to 8160 bytes. Start `subject` with a domain label (`hmac:<purpose>`).
   * Never log the result.
   */
  deriveBytes(subject: string, length: number): Buffer {
    if (subject === '') throw deriveError('the subject is empty');
    if (!Number.isInteger(length) || length < 1 || length > MAX_DERIVED_BYTES) throw deriveError(`the length must be 1 to ${MAX_DERIVED_BYTES} bytes`);
    const message = Buffer.concat([DERIVE_BYTES_LABEL, Buffer.from(subject, 'utf8')]);
    const derive = this.key(this.ring.derive);
    const blocks: Buffer[] = [];
    for (let i = 0; i * BLOCK_BYTES < length; i++) {
      const index = Buffer.alloc(4);
      index.writeUInt32BE(i);
      blocks.push(createHmac('sha256', derive).update(Buffer.concat([message, index])).digest());
    }
    return Buffer.concat(blocks).subarray(0, length);
  }

  private key(id: string): Buffer {
    const key = this.ring.keys.get(id);
    if (key === undefined) {
      throw new LaunchwrightError('secrets.sealed.unknown_key', `cannot open the sealed value: no key with the id ${id} in secrets.sealed.keys`, {
        context: { keyId: id },
      });
    }
    return key;
  }
}

function deriveError(reason: string): LaunchwrightError {
  return new LaunchwrightError('secrets.sealed.derive', `cannot derive a secret: ${reason}`);
}
