import { describe, expect, it } from 'vitest';
import { normalizeSql } from '../../../src/index.mts';
import { comparableSql } from '../../../src/services/sql-text.mts';

describe('normalizeSql', () => {
  it('collapses whitespace outside quotes and trims the ends', () => {
    expect(normalizeSql('  "price"\n   >\t0  ')).toBe('"price" > 0');
  });

  it('keeps whitespace inside a literal and a quoted name', () => {
    expect(normalizeSql(`"a  b" =  'x   y'  and  'it''s  ok' <> c`)).toBe(`"a  b" = 'x   y' and 'it''s  ok' <> c`);
  });
});

describe('comparableSql', () => {
  it('drops the table qualifier of a column and collapses whitespace', () => {
    expect(comparableSql('"events"."amount"   >\n 0', 'events')).toBe('"amount" > 0');
    expect(comparableSql('"amount" > 0', 'events')).toBe('"amount" > 0');
  });

  it('keeps a literal that holds the qualifier, and the qualifier of another table', () => {
    expect(comparableSql(`"events"."kind" <> '"events"."kind"' and "users"."id" is null`, 'events')).toBe(`"kind" <> '"events"."kind"' and "users"."id" is null`);
  });
});
