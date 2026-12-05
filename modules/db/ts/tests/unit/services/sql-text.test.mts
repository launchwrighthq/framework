import { describe, expect, it } from 'vitest';
import { normalizeSql } from '../../../src/index.mts';

describe('normalizeSql', () => {
  it('collapses whitespace outside quotes and trims the ends', () => {
    expect(normalizeSql('  "price"\n   >\t0  ')).toBe('"price" > 0');
  });

  it('keeps whitespace inside a literal and a quoted name', () => {
    expect(normalizeSql(`"a  b" =  'x   y'  and  'it''s  ok' <> c`)).toBe(`"a  b" = 'x   y' and 'it''s  ok' <> c`);
  });
});
