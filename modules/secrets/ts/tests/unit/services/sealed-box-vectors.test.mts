// Cross-language vectors. The `ts` vectors are sealed by this TS code; the Python tests open them.
// The `py` vectors are sealed by the Python code; this test opens them.
// To write new `ts` vectors: LW_TEST_WRITE_VECTORS=1 pnpm --filter @launchwrighthq/secrets test.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SealedBox } from '../../../src/index.mts';
import { SEALED_VECTORS } from '../../support/paths.mts';

interface Vector {
  plain: string;
  aad: string;
  sealed: string;
  blindIndex: string;
}
interface VectorFile {
  key: string;
  indexKey: string;
  inputs: Array<{ plain: string; aad: string }>;
  ts: Vector[];
  py: Vector[];
  /** Vectors in the `v2.<kid>.` layout, sealed with the key id `kid`. */
  keyed: { kid: string; key: string; ts: Vector[]; py: Vector[] };
}

const file = JSON.parse(readFileSync(SEALED_VECTORS, 'utf8')) as VectorFile;
const box = new SealedBox({ key: file.key, indexKey: file.indexKey });
const keyedBox = new SealedBox({ key: file.key, keys: { [file.keyed.kid]: file.keyed.key }, current: file.keyed.kid, indexKey: file.indexKey });
const vectorsOf = (b: SealedBox): Vector[] => file.inputs.map(({ plain, aad }) => ({ plain, aad, sealed: b.seal(plain, aad), blindIndex: b.blindIndex(plain) }));

if (process.env.LW_TEST_WRITE_VECTORS === '1') {
  file.ts = vectorsOf(box);
  file.keyed.ts = vectorsOf(keyedBox);
  writeFileSync(SEALED_VECTORS, `${JSON.stringify(file, null, 2)}\n`);
}

describe('sealed box vectors shared with Python', () => {
  it('has a ts and a py vector for each input', () => {
    expect(file.inputs.length).toBeGreaterThan(0);
    for (const side of [file.ts, file.py]) expect(side.map(({ plain, aad }) => ({ plain, aad }))).toEqual(file.inputs);
  });

  for (const origin of ['ts', 'py'] as const) {
    it(`opens every ${origin} vector and gives the same blind index`, () => {
      for (const v of file[origin]) {
        expect(v.sealed).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
        expect(box.open(v.sealed, v.aad)).toBe(v.plain);
        expect(box.blindIndex(v.plain)).toBe(v.blindIndex);
      }
    });
  }

  it('opens the body of each vector in the v2.<kid>. layout with the key of that id', () => {
    const keyed = new SealedBox({ keys: { k2026: file.key }, indexKey: file.indexKey });
    for (const v of [...file.ts, ...file.py]) {
      const body = v.sealed.slice('v1.'.length);
      expect(keyed.open(`v2.k2026.${body}`, v.aad)).toBe(v.plain);
      expect(box.open(`v2.default.${body}`, v.aad)).toBe(v.plain);
    }
  });

  for (const origin of ['ts', 'py'] as const) {
    it(`opens every keyed ${origin} vector in the v2 layout with the key of its key id`, () => {
      expect(file.keyed[origin].map(({ plain, aad }) => ({ plain, aad }))).toEqual(file.inputs);
      for (const v of file.keyed[origin]) {
        expect(v.sealed.startsWith(`v2.${file.keyed.kid}.`)).toBe(true);
        expect(keyedBox.open(v.sealed, v.aad)).toBe(v.plain);
      }
    });
  }

  it('refuses a keyed vector with secrets.sealed.unknown_key when the box has no key of its id', () => {
    const v = file.keyed.py[0]!;
    expect(() => box.open(v.sealed, v.aad)).toThrow(expect.objectContaining({ code: 'secrets.sealed.unknown_key', context: { keyId: file.keyed.kid } }));
  });

  it('a py vector does not open with another AAD', () => {
    const v = file.py[0]!;
    expect(() => box.open(v.sealed, `${v.aad}x`)).toThrow(expect.objectContaining({ code: 'secrets.sealed.open' }));
  });
});
