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
