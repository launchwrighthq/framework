import { describe, expect, it } from 'vitest';
import { auditCursor, readAuditCursor, sortOf } from '../../../src/services/sort.mts';

const AT = '2000-01-01 00:00:00.123456+00';
const ID = '0190f0f0-0000-7000-8000-0000000000aa';

describe('sortOf', () => {
  it.each([
    [undefined, { field: 'at', dir: 'desc' }],
    ['desc', { field: 'at', dir: 'desc' }],
    ['asc', { field: 'at', dir: 'asc' }],
    ['at', { field: 'at', dir: 'asc' }],
    ['-actor', { field: 'actor', dir: 'desc' }],
    ['action', { field: 'action', dir: 'asc' }],
    ['-entity', { field: 'entity', dir: 'desc' }],
  ] as const)('reads the field and the direction of the order %s', (order, sort) => {
    expect(sortOf(order)).toEqual(sort);
  });

  it('refuses an order that names no sort field', () => {
    expect(() => sortOf('-reason' as never)).toThrow(expect.objectContaining({ code: 'audit.query.order' }));
  });
});

describe('readAuditCursor', () => {
  it('reads back the key of a time order and of a field order', () => {
    expect(readAuditCursor(auditCursor({ at: AT, id: ID }))).toEqual({ at: AT, id: ID });
    expect(readAuditCursor(auditCursor({ at: AT, id: ID, sort: { field: 'actor', value: 'ann' } }))).toEqual({ at: AT, id: ID, sort: { field: 'actor', value: 'ann' } });
  });

  it('refuses a cursor of three parts or with a number', () => {
    for (const parts of [[AT, ID, 'actor'], [AT, 1]]) {
      expect(() => readAuditCursor(Buffer.from(JSON.stringify(parts)).toString('base64url'))).toThrow(expect.objectContaining({ code: 'audit.query.cursor' }));
    }
  });
});
