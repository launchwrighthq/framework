import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { isForeignSealed, LEGACY_LAYOUTS, LegacyBox, legacyBoxOf, legacyKeyBytes, type LegacyLayout, SealedBox } from '../../../src/index.mts';
import { LEGACY_KEY, sealIvTagBody, sealNonceBodyTag } from '../../support/legacy.mts';

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    return (error as LaunchwrightError).code;
  }
  return 'no error';
};

describe('LegacyBox', () => {
  it('opens the iv-tag-body layout', () => {
    const box = new LegacyBox('legacy-a', 'iv-tag-body', LEGACY_KEY);
    expect(box.openText(sealIvTagBody('fixture-value-a'))).toBe('fixture-value-a');
  });

  it('opens the nonce-body-tag layout', () => {
    const box = new LegacyBox('legacy-b', 'nonce-body-tag', LEGACY_KEY);
    expect(box.openText(sealNonceBodyTag('fixture-value-b'))).toBe('fixture-value-b');
  });

  it('returns the plain bytes of a binary value', () => {
    const bytes = Buffer.from([0, 255, 16, 32]);
    expect(new LegacyBox('legacy-c', 'iv-tag-body', LEGACY_KEY).open(sealIvTagBody(bytes))).toEqual(bytes);
  });

  it('refuses a wrong key, a wrong layout and a framework value with a named error', () => {
    const value = sealIvTagBody('x');
    expect(code(() => new LegacyBox('a', 'iv-tag-body', Buffer.alloc(32, 9)).open(value))).toBe('secrets.legacy.open');
    expect(code(() => new LegacyBox('a', 'nonce-body-tag', LEGACY_KEY).open(value))).toBe('secrets.legacy.open');
    expect(code(() => new LegacyBox('a', 'iv-tag-body', LEGACY_KEY).open('v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'))).toBe('secrets.legacy.open');
  });
});

describe('legacyKeyBytes', () => {
  it('reads a base64 key and a hex key and refuses a short one', () => {
    expect(legacyKeyBytes(LEGACY_KEY.toString('base64'), 'base64', 'a')).toEqual(LEGACY_KEY);
    expect(legacyKeyBytes(LEGACY_KEY.toString('hex'), 'hex', 'a')).toEqual(LEGACY_KEY);
    expect(code(() => legacyKeyBytes('abcd', 'hex', 'a'))).toBe('secrets.legacy.key');
  });
});

describe('legacyBoxOf', () => {
  it('builds the named reader and names the config key of an unknown one', () => {
    const legacy = { 'legacy-a': { layout: 'iv-tag-body' as const, key: LEGACY_KEY.toString('hex'), keyEncoding: 'hex' as const } };
    expect(legacyBoxOf(legacy, 'legacy-a').openText(sealIvTagBody('s'))).toBe('s');
    let error: unknown;
    try {
      legacyBoxOf(legacy, 'nope');
    } catch (e) {
      error = e;
    }
    expect((error as LaunchwrightError).context.key).toBe('secrets.legacy.nope');
  });
});

describe('isForeignSealed', () => {
  it('tells a four-part v1. value from the SealedBox format', () => {
    const box = new SealedBox({ key: Buffer.alloc(32, 1), indexKey: Buffer.alloc(32, 2) });
    expect(isForeignSealed(sealNonceBodyTag('x'))).toBe(true);
    expect(isForeignSealed(box.seal('x', 'a'))).toBe(false);
  });
});

interface SampleValue {
  what: string;
  plain: string;
  sealed: string;
}

const samples = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'legacy-box', 'samples.json'), 'utf8')) as {
  keyBase64: string;
  keyHex: string;
} & Record<LegacyLayout, SampleValue[]>;

describe('LegacyBox on the sample values of each layout', () => {
  it.each(LEGACY_LAYOUTS)('opens every %s value with the base64 and the hex key', (layout) => {
    for (const encoding of ['base64', 'hex'] as const) {
      const key = legacyKeyBytes(encoding === 'base64' ? samples.keyBase64 : samples.keyHex, encoding, 'sample');
      const box = new LegacyBox('sample', layout, key);
      expect(samples[layout].map((v) => box.openText(v.sealed))).toEqual(samples[layout].map((v) => v.plain));
    }
  });

  it.each(LEGACY_LAYOUTS)('refuses every %s value under the other layout with a named error', (layout) => {
    const other = LEGACY_LAYOUTS.find((l) => l !== layout) as LegacyLayout;
    const box = new LegacyBox('sample', other, legacyKeyBytes(samples.keyBase64, 'base64', 'sample'));
    expect(samples[layout].map((v) => code(() => box.open(v.sealed)))).toEqual(samples[layout].map(() => 'secrets.legacy.open'));
  });
});
