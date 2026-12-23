import { describe, expect, it } from 'vitest';
import type { GridState } from '../../../../src/react/services/grid-state.mts';
import { staticPage, staticRows } from '../../../../src/react/services/grid-static.mts';

interface Row {
  id: string;
  name: string;
  state: string;
  count: number | null;
}

const ROWS: Row[] = [
  { id: 'a', name: 'Ann Lee', state: 'open', count: 10 },
  { id: 'b', name: 'Bob Ray', state: 'closed', count: 2 },
  { id: 'c', name: 'Cid Ann', state: 'open', count: null },
  { id: 'd', name: 'Dee Fox', state: 'open', count: 7 },
];

const OPTS = { filterTypes: { state: 'select' as const, name: 'text' as const }, searchKeys: ['id', 'name'] };
const state = (over: Partial<GridState> = {}): GridState => ({ page: 1, pageSize: 2, sort: null, cursor: null, filters: {}, ...over });

describe('staticRows', () => {
  it('matches the search on any search key with no case', () => {
    expect(staticRows(ROWS, state({ filters: { q: 'ANN' } }), OPTS).map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('matches a select filter on the whole value and a text filter on a part', () => {
    expect(staticRows(ROWS, state({ filters: { state: 'open', name: 'fox' } }), OPTS).map((r) => r.id)).toEqual(['d']);
    expect(staticRows(ROWS, state({ filters: { state: 'ope' } }), OPTS)).toEqual([]);
  });

  it('matches one of the values of a multi filter, and yes or no of a boolean filter', () => {
    const opts = { filterTypes: { state: 'multi' as const, on: 'boolean' as const }, searchKeys: [] };
    const rows = [{ id: 'a', state: 'open', on: true }, { id: 'b', state: 'closed', on: false }, { id: 'c', state: 'held', on: null }];
    expect(staticRows(rows, state({ filters: { state: 'open,held' } }), opts).map((r) => r.id)).toEqual(['a', 'c']);
    expect(staticRows(rows, state({ filters: { on: 'false' } }), opts).map((r) => r.id)).toEqual(['b', 'c']);
  });

  it('keeps the last number of a number range and leaves out the last instant of a date range', () => {
    const opts = { filterTypes: { n: 'number-range' as const, at: 'date-range' as const }, searchKeys: [] };
    const rows = [
      { id: 'a', n: 1, at: '2026-12-01T00:00:00Z' },
      { id: 'b', n: 5, at: '2026-12-02T00:00:00Z' },
      { id: 'c', n: null, at: null },
    ];
    expect(staticRows(rows, state({ filters: { nFrom: '1', nTo: '5' } }), opts).map((r) => r.id)).toEqual(['a', 'b']);
    expect(staticRows(rows, state({ filters: { atFrom: '2026-12-01T00:00:00Z', atTo: '2026-12-02T00:00:00Z' } }), opts).map((r) => r.id)).toEqual(['a']);
  });

  it('sorts numbers as numbers and puts an empty value last both ways', () => {
    expect(staticRows(ROWS, state({ sort: { key: 'count', dir: 'asc' } }), OPTS).map((r) => r.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(staticRows(ROWS, state({ sort: { key: 'count', dir: 'desc' } }), OPTS).map((r) => r.id)).toEqual(['a', 'd', 'b', 'c']);
  });
});

describe('staticPage', () => {
  it('gives one page of the matches and the count of every match', () => {
    expect(staticPage(ROWS, state({ page: 2 }), OPTS)).toEqual({ rows: [ROWS[2], ROWS[3]], total: 4 });
  });
});
