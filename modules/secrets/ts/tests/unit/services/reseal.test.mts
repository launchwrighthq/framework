import { describe, expect, it } from 'vitest';
import { aadTemplate, base32, LegacyBox, reseal, type ResealRow, type ResealTarget, SealedBox } from '../../../src/index.mts';
import { LEGACY_KEY, sealIvTagBody } from '../../support/legacy.mts';

const box = new SealedBox({ key: Buffer.alloc(32, 1), indexKey: Buffer.alloc(32, 2) });
const legacy = new LegacyBox('legacy-a', 'iv-tag-body', LEGACY_KEY);
const aad = aadTemplate('integrations.api_token:{id}');

function memory(rows: ResealRow[]): ResealTarget & { rows: Map<string, string | null> } {
  const map = new Map(rows.map((r) => [r.id, r.value]));
  return {
    rows: map,
    read: async () => [...map].map(([id, value]) => ({ id, value })),
    async write(id, from, to) {
      if (map.get(id) !== from) return false;
      map.set(id, to);
      return true;
    },
  };
}

describe('reseal', () => {
  it('seals each foreign value again under its AAD and keeps current and empty rows', async () => {
    const current = box.seal('KEEP', 'integrations.api_token:3');
    const target = memory([
      { id: '1', value: sealIvTagBody('JBSWY3DP') },
      { id: '2', value: null },
      { id: '3', value: current },
    ]);
    const report = await reseal(target, { legacy, box, aad });
    expect(report).toEqual({ resealed: ['1'], current: 1, empty: 1, failed: [] });
    expect(box.open(target.rows.get('1') as string, 'integrations.api_token:1')).toBe('JBSWY3DP');
    expect(target.rows.get('3')).toBe(current);
  });

  it('writes nothing in a dry run', async () => {
    const value = sealIvTagBody('JBSWY3DP');
    const target = memory([{ id: '1', value }]);
    expect((await reseal(target, { legacy, box, aad, dryRun: true })).resealed).toEqual(['1']);
    expect(target.rows.get('1')).toBe(value);
  });

  it('turns binary plain bytes into base32 text', async () => {
    const bytes = Buffer.from('12345678901234567890', 'ascii');
    const target = memory([{ id: '7', value: sealIvTagBody(bytes) }]);
    await reseal(target, { legacy, box, aad, plain: 'base32' });
    expect(box.open(target.rows.get('7') as string, 'integrations.api_token:7')).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('seals a value with an older key id again with the current key, and a second run skips it', async () => {
    const rotated = new SealedBox({ key: Buffer.alloc(32, 1), keys: { k2026: Buffer.alloc(32, 5) }, current: 'k2026', indexKey: Buffer.alloc(32, 2) });
    const target = memory([{ id: '4', value: box.seal('JBSWY3DP', 'integrations.api_token:4') }]);
    expect(await reseal(target, { legacy, box: rotated, aad })).toEqual({ resealed: ['4'], current: 0, empty: 0, failed: [] });
    expect(target.rows.get('4')).toMatch(/^v2\.k2026\./);
    expect(rotated.open(target.rows.get('4') as string, 'integrations.api_token:4')).toBe('JBSWY3DP');
    expect(await reseal(target, { legacy, box: rotated, aad })).toEqual({ resealed: [], current: 1, empty: 0, failed: [] });
  });

  it('seals every row under one fixed AAD when the AAD function ignores the row id', async () => {
    const target = memory([
      { id: '1', value: sealIvTagBody('JBSWY3DP') },
      { id: '2', value: sealIvTagBody('GEZDGNBV') },
    ]);
    expect(await reseal(target, { legacy, box, aad: () => 'totp' })).toEqual({ resealed: ['1', '2'], current: 0, empty: 0, failed: [] });
    expect([box.open(target.rows.get('1') as string, 'totp'), box.open(target.rows.get('2') as string, 'totp')]).toEqual(['JBSWY3DP', 'GEZDGNBV']);
  });

  it('reports a row that opens with neither box by its error code only', async () => {
    const target = memory([
      { id: '1', value: sealIvTagBody('x', Buffer.alloc(32, 9)) },
      { id: '2', value: box.seal('x', 'integrations.api_token:other') },
    ]);
    const report = await reseal(target, { legacy, box, aad });
    expect(report.failed).toEqual([
      { id: '1', code: 'secrets.legacy.open' },
      { id: '2', code: 'secrets.sealed.open' },
    ]);
  });

  it('rotates without a legacy reader and fails a foreign row with secrets.sealed.foreign', async () => {
    const target = memory([
      { id: '1', value: sealIvTagBody('x') },
      { id: '2', value: box.seal('KEEP', 'integrations.api_token:2') },
    ]);
    const report = await reseal(target, { box, aad });
    expect(report).toEqual({ resealed: [], current: 1, empty: 0, failed: [{ id: '1', code: 'secrets.sealed.foreign' }] });
  });
});

describe('aadTemplate', () => {
  it('refuses a template without the row id and names the fixed AAD flag', () => {
    expect(() => aadTemplate('integrations.api_token')).toThrow(
      expect.objectContaining({
        code: 'secrets.reseal.aad',
        message: 'the AAD template must hold {id}, so each row gets its own AAD: integrations.api_token; for values sealed with one fixed AAD, pass --aad-fixed',
      }),
    );
  });
});

describe('base32', () => {
  it('encodes the RFC 4648 test vectors without padding', () => {
    expect(['', 'f', 'fo', 'foo', 'foob', 'fooba', 'foobar'].map((s) => base32(Buffer.from(s)))).toEqual(['', 'MY', 'MZXQ', 'MZXW6', 'MZXW6YQ', 'MZXW6YTB', 'MZXW6YTBOI']);
  });
});
