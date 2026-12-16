import { describe, expect, it } from 'vitest';
import { listAnswer, pageRows } from '../../../../src/demo/services/list-query.mts';

const rows = [
  { id: 1, name: 'Ada', status: 'active', score: 30 },
  { id: 2, name: 'Bob', status: 'blocked', score: 10 },
  { id: 3, name: 'Cleo', status: 'active', score: 20 },
  { id: 4, name: 'Dan', status: 'active', score: null },
];
const page = { defaultSize: 2, cursorOffsets: new Map<string, number>() };

describe('listAnswer', () => {
  it('filters, sorts and pages the rows in the shape of the template', () => {
    const template = { rows: [], total: 99, totals: { all: 4 } };
    const answer = listAnswer(template, rows, 'status=active&sort=-score&page=1&pageSize=2', page);
    expect(answer).toEqual({ rows: [rows[0], rows[2]], total: 3, totals: { all: 4 } });
  });

  it('finds the search text in any string field', () => {
    expect(listAnswer({ rows: [], total: 0 }, rows, 'q=CLE', page)).toEqual({ rows: [rows[2]], total: 1 });
  });

  it('leaves out a filter on a key that no row holds', () => {
    expect(listAnswer([], rows, 'from=2026-01-01&pageSize=10', page)).toEqual(rows);
  });

  it('puts null values last in both sort directions', () => {
    const answer = listAnswer({ rows: [] }, rows, 'sort=score&pageSize=10', page) as { rows: Array<{ id: number }> };
    expect(answer.rows.map((r) => r.id)).toEqual([2, 3, 1, 4]);
  });
});

describe('pageRows', () => {
  it('pages by cursor and gives a demo cursor for the next page', () => {
    const first = pageRows(rows, new URLSearchParams('pageSize=3'), page);
    expect(first.nextCursor).toBe('demo-3');
    expect(pageRows(rows, new URLSearchParams(`pageSize=3&cursor=${first.nextCursor}`), page)).toEqual({ rows: [rows[3]], nextCursor: null });
  });

  it('starts a recorded cursor at its recorded offset', () => {
    const recorded = { defaultSize: 2, cursorOffsets: new Map([['abc', 2]]) };
    expect(pageRows(rows, new URLSearchParams('cursor=abc'), recorded).rows).toEqual([rows[2], rows[3]]);
  });
});
