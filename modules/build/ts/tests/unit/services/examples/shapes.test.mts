import { describe, expect, it } from 'vitest';
import { callKey, callShapes, maskValue, renderShape, shapeChanges, shapeOf } from '../../../../src/services/examples/shapes.mts';

const UUID = '0193b8a0-7c2e-7000-8000-0000000000aa';

describe('maskValue', () => {
  it('masks a date, a date-time and a UUID and keeps any other text', () => {
    expect(['2026-12-16', '2026-12-16T03:09:30.187Z', '2026-12-16T10:00+03:00', UUID, '2026', 'abc'].map(maskValue)).toEqual([
      '<date>',
      '<date>',
      '<date>',
      '<uuid>',
      '2026',
      'abc',
    ]);
  });
});

describe('callKey', () => {
  it('masks each date and UUID in the path and the query and sorts the pairs', () => {
    expect(callKey('get', `/v1/users/${UUID}`, `to=2026-12-16T03%3A09%3A30.187Z&limit=5&owner=${UUID}`)).toBe('GET /v1/users/<uuid>?limit=5&owner=<uuid>&to=<date>');
  });

  it('leaves out the ? of a call with no query', () => {
    expect(callKey('POST', '/account/auth/totp/enroll', '')).toBe('POST /account/auth/totp/enroll');
  });
});

describe('shapeOf and renderShape', () => {
  it('gives the keys and the value types and no value', () => {
    expect(renderShape(shapeOf({ id: 'a', n: 1, ok: true, none: null, tags: ['x'] }))).toBe('{id:string,n:number,none:null,ok:boolean,tags:[string]}');
  });

  it('gives an array the union of its item shapes, with a key that one item lacks as optional', () => {
    const rows = [
      { id: 'a', note: null },
      { id: 'b', note: 'hi', extra: 1 },
    ];
    expect(renderShape(shapeOf(rows))).toBe('[{extra?:number,id:string,note:null|string}]');
  });

  it('gives the same shape to two lists of one seed with other ids and values', () => {
    const a = [{ id: UUID, at: '2026-12-16T10:00:00Z', name: 'Ada' }];
    const b = [{ id: '0193b8a0-7c2e-7000-8000-0000000000bb', at: '2026-12-17T08:00:00Z', name: 'Bob' }];
    expect(renderShape(shapeOf(a))).toBe(renderShape(shapeOf(b)));
  });

  it('shows an empty array as [] and masks a key that is a date or a UUID', () => {
    expect(renderShape(shapeOf({ rows: [], byDay: { '2026-12-15': 1, '2026-12-16': 2 }, [UUID]: 'x' }))).toBe('{<uuid>:string,byDay:{<date>:number},rows:[]}');
  });

  it('merges an array of an empty and a full list into the item shape', () => {
    expect(renderShape(shapeOf([[], [{ a: 1 }]]))).toBe('[[{a:number}]]');
  });
});

describe('callShapes and shapeChanges', () => {
  const fixture = { method: 'GET', path: '/v1/audit', query: 'limit=5&to=2026-12-16T03%3A09%3A30.187Z', status: 200, body: { rows: [{ id: UUID }] } };

  it('keys each call by its masked call and gives its status and shape', () => {
    expect([...callShapes([fixture])]).toEqual([['GET /v1/audit?limit=5&to=<date>', '200 {rows:[{id:string}]}']]);
  });

  it('finds no change between two records that differ in values and dates only', () => {
    const later = { ...fixture, query: 'limit=5&to=2026-12-20T08%3A00%3A00.000Z', body: { rows: [{ id: 'other' }] } };
    expect(shapeChanges(callShapes([fixture]), callShapes([later]))).toEqual([]);
  });

  it('names an added, a removed and a changed call', () => {
    const committed = callShapes([fixture, { ...fixture, path: '/v1/gone', query: '' }]);
    const recorded = callShapes([{ ...fixture, status: 404 }, { ...fixture, path: '/v1/new', query: '' }]);
    expect(shapeChanges(committed, recorded)).toEqual([
      { call: 'GET /v1/audit?limit=5&to=<date>', change: 'changed', was: '200 {rows:[{id:string}]}', now: '404 {rows:[{id:string}]}' },
      { call: 'GET /v1/gone', change: 'removed' },
      { call: 'GET /v1/new', change: 'added' },
    ]);
  });
});
