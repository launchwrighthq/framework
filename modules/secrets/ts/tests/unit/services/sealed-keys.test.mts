import { describe, expect, it } from 'vitest';
import { keyRing, keysFromEnv, sealedOptionsFromEnv } from '../../../src/services/sealed-keys.mts';

const A = Buffer.alloc(32, 1);
const B = Buffer.alloc(32, 3);

function keyError(key: string): unknown {
  return expect.objectContaining({ code: 'secrets.sealed.key', context: { key } });
}

describe('keyRing', () => {
  it('gives key the id default and uses it to seal and derive', () => {
    const ring = keyRing({ key: A, keys: { k2: B } });
    expect([...ring.keys.keys()]).toEqual(['default', 'k2']);
    expect(ring).toMatchObject({ current: 'default', derive: 'default' });
  });

  it('takes current and deriveKey from the options', () => {
    expect(keyRing({ key: A, keys: { k2: B }, current: 'k2' })).toMatchObject({ current: 'k2', derive: 'default' });
    expect(keyRing({ keys: { k1: A, k2: B }, current: 'k2', deriveKey: 'k1' })).toMatchObject({ current: 'k2', derive: 'k1' });
  });

  it('picks the only key when current is not set', () => {
    expect(keyRing({ keys: { k1: A } })).toMatchObject({ current: 'k1', derive: 'k1' });
  });

  it('keeps derive on its key id when a new key id becomes current, as in Python', () => {
    expect(keyRing({ keys: { k2025: A, k2026: B }, current: 'k2026', deriveKey: 'k2025' })).toMatchObject({ current: 'k2026', derive: 'k2025' });
    expect(() => keyRing({ keys: { k2025: A, k2026: B }, current: 'k2026' })).toThrow(keyError('deriveKey'));
    expect(() => keyRing({ keys: { a: A, b: B }, current: 'a' })).toThrow(keyError('deriveKey'));
  });

  it('names the config key of each bad option', () => {
    expect(() => keyRing({})).toThrow(keyError('key'));
    expect(() => keyRing({ keys: { k1: A, k2: B } })).toThrow(keyError('current'));
    expect(() => keyRing({ keys: { k1: A }, current: 'k9' })).toThrow(keyError('current'));
    expect(() => keyRing({ keys: { k1: A }, deriveKey: 'k9' })).toThrow(keyError('deriveKey'));
    expect(() => keyRing({ keys: { 'k.1': A } })).toThrow(keyError('keys.k.1'));
    expect(() => keyRing({ key: A, keys: { default: B } })).toThrow(keyError('keys.default'));
    expect(() => keyRing({ keys: { k1: Buffer.alloc(16) } })).toThrow(keyError('keys.k1'));
  });
});

describe('keysFromEnv', () => {
  it('reads the key of each env key name', () => {
    expect(keysFromEnv({ k2026: 'SEAL_KEY_2026' }, { SEAL_KEY_2026: 'value-of-key' })).toEqual({ k2026: 'value-of-key' });
    expect(sealedOptionsFromEnv({ current: 'k2026', keys: { k2026: 'SEAL_KEY_2026' } }, { SEAL_KEY_2026: 'v' })).toEqual({ current: 'k2026', keys: { k2026: 'v' } });
  });

  it('names the env key and the key id of a missing or empty value', () => {
    for (const env of [{}, { SEAL_KEY_2026: '' }]) {
      expect(() => keysFromEnv({ k2026: 'SEAL_KEY_2026' }, env)).toThrow(
        expect.objectContaining({ code: 'secrets.sealed.key', context: { key: 'keys.k2026' }, message: 'the env key SEAL_KEY_2026 of key id k2026 is not set' }),
      );
    }
  });
});
