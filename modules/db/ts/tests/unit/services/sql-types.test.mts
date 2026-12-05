import { describe, expect, it } from 'vitest';
import { canonicalType } from '../../../src/index.mts';
import { sqlTsType } from '../../../src/services/sql-types.mts';

describe('canonicalType', () => {
  it.each([
    ['FLOAT', 'double precision'],
    ['FLOAT(24)', 'real'],
    ['DOUBLE PRECISION', 'double precision'],
    ['CHARACTER VARYING(40)', 'varchar(40)'],
    ['VARCHAR', 'varchar'],
    ['NUMERIC(10,2)', 'numeric(10, 2)'],
    ['TIMESTAMP WITHOUT TIME ZONE', 'timestamp'],
    ['TIMESTAMP(3) WITH TIME ZONE', 'timestamp(3) with time zone'],
    ['INTEGER[]', 'integer[]'],
    ['bool', 'boolean'],
    ['product_status', 'product_status'],
  ])('gives the drizzle form of %s', (raw, expected) => {
    expect(canonicalType(raw)).toBe(expected);
  });
});

describe('sqlTsType', () => {
  it.each([
    ['double precision', 'number'],
    ['bigint', 'string'],
    ['timestamp with time zone', 'Date'],
    ['jsonb', 'unknown'],
    ['text[]', 'string[]'],
    ['product_status', 'string'],
  ])('gives the node-postgres type of %s', (type, expected) => {
    expect(sqlTsType(type)).toBe(expected);
  });
});
