import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { SealedBox, sealedKeyId } from '../../../src/index.mts';
import { LEGACY_KEY, sealIvTagBody, sealNonceBodyTag } from '../../support/legacy.mts';

const KEY = Buffer.alloc(32, 1).toString('base64');
const INDEX_KEY = Buffer.alloc(32, 2).toString('base64');
const box = new SealedBox({ key: KEY, indexKey: INDEX_KEY });

const OPEN_FAILED = expect.objectContaining({ code: 'secrets.sealed.open' });

describe('SealedBox', () => {
  it('seals to v1.<base64url> of nonce, ciphertext and tag, and opens it', () => {
    const sealed = box.seal('alice@example.com', 'users.email:42');
    expect(sealed).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(Buffer.from(sealed.slice(3), 'base64url')).toHaveLength(12 + 'alice@example.com'.length + 16);
    expect(box.open(sealed, 'users.email:42')).toBe('alice@example.com');
  });

  it('uses a new random nonce per seal', () => {
    const a = box.seal('same', 'aad');
    const b = box.seal('same', 'aad');
    expect(a).not.toBe(b);
    expect(Buffer.from(a.slice(3), 'base64url').subarray(0, 12)).not.toEqual(Buffer.from(b.slice(3), 'base64url').subarray(0, 12));
  });

  it('seals an empty string and unicode text', () => {
    expect(box.open(box.seal('', 'a'), 'a')).toBe('');
    expect(box.open(box.seal('Grüße, 世界 🔐', 'a'), 'a')).toBe('Grüße, 世界 🔐');
  });

  it('refuses a wrong AAD, a wrong key, a changed byte, a bad prefix and a short value', () => {
    const sealed = box.seal('value', 'users.email:42');
    expect(() => box.open(sealed, 'users.email:43')).toThrow(OPEN_FAILED);
    expect(() => new SealedBox({ key: Buffer.alloc(32, 3), indexKey: INDEX_KEY }).open(sealed, 'users.email:42')).toThrow(OPEN_FAILED);
    const raw = Buffer.from(sealed.slice(3), 'base64url');
    raw[14] = raw[14]! ^ 1;
    expect(() => box.open(`v1.${raw.toString('base64url')}`, 'users.email:42')).toThrow(OPEN_FAILED);
    expect(() => box.open(`v2.${sealed.slice(3)}`, 'users.email:42')).toThrow(OPEN_FAILED);
    expect(() => box.open('v1.AAAA', 'users.email:42')).toThrow(OPEN_FAILED);
    expect(() => box.open('v1.not+base64url/', 'users.email:42')).toThrow(OPEN_FAILED);
  });

  it('the open error never contains the plain value', () => {
    const sealed = box.seal('plain-value-to-hide', 'a');
    const error = (() => {
      try {
        return box.open(sealed, 'b');
      } catch (err) {
        return err;
      }
    })();
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as Error).message).not.toContain('plain-value-to-hide');
  });

  it('blindIndex is HMAC-SHA256 hex with the index key, not the sealing key', () => {
    const expected = createHmac('sha256', Buffer.alloc(32, 2)).update('alice@example.com').digest('hex');
    expect(box.blindIndex('alice@example.com')).toBe(expected);
    expect(box.blindIndex('alice@example.com')).toMatch(/^[0-9a-f]{64}$/);
    expect(box.blindIndex('alice@example.com')).not.toBe(createHmac('sha256', Buffer.alloc(32, 1)).update('alice@example.com').digest('hex'));
  });

  it('refuses a key that is not 32 bytes, and an index key equal to the key', () => {
    expect(() => new SealedBox({ key: Buffer.alloc(16).toString('base64'), indexKey: INDEX_KEY })).toThrow(
      expect.objectContaining({ code: 'secrets.sealed.key', context: { key: 'key' } }),
    );
    expect(() => new SealedBox({ key: KEY, indexKey: KEY })).toThrow(expect.objectContaining({ context: { key: 'indexKey' } }));
  });

  it('accepts base64url keys and raw bytes', () => {
    const urlKey = Buffer.alloc(32, 0xfb).toString('base64url');
    const a = new SealedBox({ key: urlKey, indexKey: Buffer.alloc(32, 2) });
    const b = new SealedBox({ key: Buffer.alloc(32, 0xfb).toString('base64'), indexKey: INDEX_KEY });
    expect(b.open(a.seal('x', 'y'), 'y')).toBe('x');
  });

  it('generateKey gives a usable 32-byte base64 key', () => {
    expect(Buffer.from(SealedBox.generateKey(), 'base64')).toHaveLength(32);
  });

  it('refuses each foreign four-part v1. layout with secrets.sealed.foreign', () => {
    for (const value of [sealIvTagBody('JBSWY3DPEHPK3PXP'), sealNonceBodyTag('JBSWY3DPEHPK3PXP')]) {
      expect(() => box.open(value, 'integrations.api_token:42')).toThrow(expect.objectContaining({ code: 'secrets.sealed.foreign' }));
    }
  });
});

describe('SealedBox.openSealedOrLegacy', () => {
  const legacy = { 'legacy-a': { layout: 'iv-tag-body', key: LEGACY_KEY.toString('base64'), keyEncoding: 'base64' } } as const;
  const withLegacy = new SealedBox({ key: KEY, legacy });

  it('opens a framework value under its AAD and a foreign value with the named reader', () => {
    expect(withLegacy.openSealedOrLegacy(withLegacy.seal('JBSWY3DP', 'totp:7'), 'totp:7', 'legacy-a')).toBe('JBSWY3DP');
    expect(withLegacy.openSealedOrLegacy(sealIvTagBody('JBSWY3DP'), 'totp:7', 'legacy-a')).toBe('JBSWY3DP');
    expect(() => withLegacy.openSealedOrLegacy(withLegacy.seal('x', 'totp:7'), 'totp:8', 'legacy-a')).toThrow(OPEN_FAILED);
  });

  it('checks the reader name for a foreign value only', () => {
    expect(withLegacy.openSealedOrLegacy(withLegacy.seal('x', 'a'), 'a', 'gone')).toBe('x');
    expect(() => withLegacy.openSealedOrLegacy(sealIvTagBody('x'), 'a', 'gone')).toThrow(expect.objectContaining({ code: 'secrets.legacy.unknown' }));
    expect(() => box.openSealedOrLegacy(sealIvTagBody('x'), 'a', 'legacy-a')).toThrow(expect.objectContaining({ code: 'secrets.legacy.unknown' }));
    expect(() => withLegacy.openSealedOrLegacy(sealIvTagBody('x', Buffer.alloc(32, 9)), 'a', 'legacy-a')).toThrow(expect.objectContaining({ code: 'secrets.legacy.open' }));
  });
});

describe('SealedBox key ids', () => {
  const NEW_KEY = Buffer.alloc(32, 5).toString('base64');
  const rotated = new SealedBox({ key: KEY, keys: { k2026: NEW_KEY }, current: 'k2026', indexKey: INDEX_KEY });

  it('seals with the current key id as v2.<kid>.<base64url>', () => {
    const sealed = rotated.seal('alice@example.com', 'users.email:42');
    expect(sealed).toMatch(/^v2\.k2026\.[A-Za-z0-9_-]+$/);
    expect(sealedKeyId(sealed)).toBe('k2026');
    expect(rotated.isCurrent(sealed)).toBe(true);
    expect(new SealedBox({ keys: { k2026: NEW_KEY }, indexKey: INDEX_KEY }).open(sealed, 'users.email:42')).toBe('alice@example.com');
  });

  it('opens a v1. value with the key id default', () => {
    const old = box.seal('alice@example.com', 'users.email:42');
    expect(sealedKeyId(old)).toBe('default');
    expect(rotated.isCurrent(old)).toBe(false);
    expect(rotated.open(old, 'users.email:42')).toBe('alice@example.com');
  });

  it('refuses a key id with no key with secrets.sealed.unknown_key', () => {
    const other = new SealedBox({ keys: { k1999: Buffer.alloc(32, 6) }, indexKey: INDEX_KEY }).seal('x', 'a');
    expect(() => rotated.open(other, 'a')).toThrow(expect.objectContaining({ code: 'secrets.sealed.unknown_key', context: { keyId: 'k1999' } }));
    expect(() => new SealedBox({ keys: { k2026: NEW_KEY }, indexKey: INDEX_KEY }).open(box.seal('x', 'a'), 'a')).toThrow(
      expect.objectContaining({ code: 'secrets.sealed.unknown_key', context: { keyId: 'default' } }),
    );
  });

  it('refuses a v2. value with no key id as an unknown format', () => {
    expect(sealedKeyId('v2.AAAA')).toBeUndefined();
    expect(() => rotated.open('v2..AAAA', 'a')).toThrow(OPEN_FAILED);
  });

  it('derives with deriveKey, so a new current key keeps each derived value', () => {
    const before = box.derive('service:office', 'abcdef0123', 16);
    expect(rotated.derive('service:office', 'abcdef0123', 16)).toBe(before);
    const named = new SealedBox({ keys: { k1: KEY, k2: NEW_KEY }, current: 'k2', deriveKey: 'k1', indexKey: INDEX_KEY });
    expect(named.derive('service:office', 'abcdef0123', 16)).toBe(before);
  });

  it('refuses an index key equal to any key', () => {
    expect(() => new SealedBox({ key: KEY, keys: { k2026: INDEX_KEY }, indexKey: INDEX_KEY })).toThrow(expect.objectContaining({ context: { key: 'indexKey' } }));
  });
});

const vectors = JSON.parse(readFileSync(new URL('../../../../fixtures/sealed-box/derive.json', import.meta.url), 'utf8')) as {
  key: string;
  cases: Array<{ subject: string; alphabet: string; length: number; classes: string[]; secret: string }>;
  bytes: Array<{ subject: string; length: number; hex: string }>;
};

describe('SealedBox.deriveBytes', () => {
  const deriver = new SealedBox({ key: vectors.key });

  it('gives the bytes of each vector that the Python algorithm wrote', () => {
    for (const c of vectors.bytes) expect(deriver.deriveBytes(c.subject, c.length).toString('hex')).toBe(c.hex);
  });

  it('gives stable bytes per subject under the bytes label', () => {
    const first = box.deriveBytes('hmac:webhook', 40);
    expect(box.deriveBytes('hmac:webhook', 40).equals(first)).toBe(true);
    expect(box.deriveBytes('hmac:webhook', 16).equals(first.subarray(0, 16))).toBe(true);
    expect(box.deriveBytes('hmac:other', 40).equals(first)).toBe(false);
    const unlabelled = createHmac('sha256', Buffer.from(KEY, 'base64')).update(Buffer.concat([Buffer.from('hmac:webhook'), Buffer.alloc(4)])).digest();
    expect(first.subarray(0, 32).equals(unlabelled)).toBe(false);
  });

  it.each([
    ['', 32],
    ['aes:7', 0],
    ['aes:7', 8161],
    ['aes:7', 1.5],
  ])('refuses a bad argument with secrets.sealed.derive (%#)', (subject, length) => {
    expect(() => deriver.deriveBytes(subject, length)).toThrow(expect.objectContaining({ code: 'secrets.sealed.derive' }));
  });
});

describe('SealedBox without an index key', () => {
  it('seals and opens, and refuses a blind index with secrets.sealed.no_index', () => {
    const plain = new SealedBox({ key: KEY });
    expect(plain.open(plain.seal('x', 'a'), 'a')).toBe('x');
    expect(() => plain.blindIndex('alice@example.com')).toThrow(expect.objectContaining({ code: 'secrets.sealed.no_index' }));
  });
});

describe('SealedBox.derive', () => {
  const deriver = new SealedBox({ key: vectors.key, indexKey: INDEX_KEY });

  it('gives the secret of each vector that the Python algorithm wrote', () => {
    for (const c of vectors.cases) expect(deriver.derive(c.subject, c.alphabet, c.length, { classes: c.classes })).toBe(c.secret);
  });

  it('gives each class at least once and only alphabet characters', () => {
    const secret = deriver.derive('admin:host-9', 'abcXYZ123', 12, { classes: ['abc', 'XYZ', '123'] });
    expect(secret).toHaveLength(12);
    expect(secret).toMatch(/^[abcXYZ123]+$/);
    for (const group of [/[abc]/, /[XYZ]/, /[123]/]) expect(secret).toMatch(group);
  });

  it.each([
    ['', 'ab', 4, [], 'the subject is empty'],
    ['s', 'aa', 4, [], 'the alphabet must hold 2 to 256 different characters'],
    ['s', 'ab', 0, [], 'the length must be 1 or more'],
    ['s', 'ab', 4, ['c'], 'each class must be a non-empty part of the alphabet'],
    ['s', 'ab', 1, ['a', 'b'], 'the length is too short to hold each class'],
  ])('refuses a bad argument with secrets.sealed.derive (%#)', (subject, alphabet, length, classes, reason) => {
    expect(() => deriver.derive(subject, alphabet, length, { classes })).toThrow(
      expect.objectContaining({ code: 'secrets.sealed.derive', message: `cannot derive a secret: ${reason}` }),
    );
  });
});
