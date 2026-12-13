import { describe, expect, it } from 'vitest';
import { normalizeSql } from '../../../src/index.mts';
import { comparableDefault, comparableSql } from '../../../src/services/sql-text.mts';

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

describe('comparableDefault', () => {
  it.each([
    [1, 'smallint', '1'],
    ["'0'", 'integer', '0'],
    ["'-1.5'", 'numeric(10, 2)', '-1.5'],
    [true, 'boolean', 'true'],
    ["'FALSE'", 'boolean', 'false'],
  ])('gives %j of a %s column the shared SQL text', (value, type, expected) => {
    expect(comparableDefault(value, type)).toBe(expected);
  });

  it.each([
    ["'0'", 'text'],
    ["'{1}'", 'integer[]'],
    ["'yes'", 'boolean'],
    ['now()', 'timestamp with time zone'],
    ["'[]'::jsonb", 'jsonb'],
  ])('keeps %j of a %s column as it is', (value, type) => {
    expect(comparableDefault(value, type)).toBe(value);
  });
});
