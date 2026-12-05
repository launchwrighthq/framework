import qrcode from 'qrcode-generator';
import { describe, expect, it } from 'vitest';
import { qrShape } from '../../../src/services/qr.mts';

/** The dark modules of a path from `qrShape`, as `row,col` without the quiet zone. */
function darkModules(path: string): Set<string> {
  return new Set(Array.from(path.matchAll(/M(\d+) (\d+)h1v1h-1z/g), (m) => `${Number(m[2]) - 4},${Number(m[1]) - 4}`));
}

describe('qrShape', () => {
  it('draws each dark module of the encoded text inside a 4-module quiet zone', () => {
    const text = 'https://example.com/join?code=42';
    const qr = qrcode(0, 'M');
    qr.addData(text, 'Byte');
    qr.make();
    const count = qr.getModuleCount();
    const want = new Set<string>();
    for (let row = 0; row < count; row += 1) for (let col = 0; col < count; col += 1) if (qr.isDark(row, col)) want.add(`${row},${col}`);
    const shape = qrShape(text);
    expect(shape.size).toBe(count + 8);
    expect(shape.viewBox).toBe(`0 0 ${count + 8} ${count + 8}`);
    expect(darkModules(shape.path)).toEqual(want);
  });

  it('grows the version with a higher error correction level', () => {
    const text = 'otpauth://totp/Example:ada@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example';
    expect(qrShape(text, 'H').size).toBeGreaterThan(qrShape(text, 'L').size);
  });
});
