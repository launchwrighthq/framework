import { describe, expect, it } from 'vitest';
import {
  applyLayout,
  clampWidth,
  COLUMN_WIDTH,
  DEFAULT_LAYOUT,
  type GridStateOptions,
  hiddenAfter,
  isChangedLayout,
  isColumnLayout,
  movedKey,
  nextSort,
  readGridState,
  withFilter,
  withFilters,
  withWidth,
  writeGridState,
} from '../../../../src/react/services/grid-state.mts';

const OPTS: GridStateOptions = {
  filterKeys: ['state', 'q'],
  sortKeys: ['name', 'createdAt'],
  defaultPageSize: 25,
  pageSizes: [25, 50, 100],
  defaultSort: { key: 'createdAt', dir: 'desc' },
};

describe('grid state in the URL', () => {
  it('reads page, size, sort, cursor and filters', () => {
    const s = readGridState(new URLSearchParams('page=3&size=50&sort=-name&cursor=abc&state=open&other=x'), OPTS);
    expect(s).toEqual({ page: 3, pageSize: 50, sort: { key: 'name', dir: 'desc' }, cursor: 'abc', filters: { state: 'open' } });
  });

  it('falls back to the defaults for bad values', () => {
    const s = readGridState(new URLSearchParams('page=0&size=7&sort=secret&q='), OPTS);
    expect(s).toEqual({ page: 1, pageSize: 25, sort: { key: 'createdAt', dir: 'desc' }, cursor: null, filters: {} });
    expect(readGridState(new URLSearchParams('page=abc'), OPTS).page).toBe(1);
  });

  it('writes only what differs from the defaults and keeps other params', () => {
    const base = new URLSearchParams('tab=two&page=9');
    const out = writeGridState(base, { page: 1, pageSize: 25, sort: { key: 'createdAt', dir: 'desc' }, cursor: null, filters: {} }, OPTS);
    expect(out.toString()).toBe('tab=two');
    const more = writeGridState(base, { page: 2, pageSize: 100, sort: { key: 'name', dir: 'asc' }, cursor: null, filters: { state: 'done' } }, OPTS);
    expect(Object.fromEntries(more)).toEqual({ tab: 'two', page: '2', size: '100', sort: 'name', state: 'done' });
  });

  it('round-trips through the URL', () => {
    const state = { page: 4, pageSize: 50, sort: { key: 'name', dir: 'desc' as const }, cursor: 'c1', filters: { q: 'ann', state: 'open' } };
    expect(readGridState(writeGridState(new URLSearchParams(), state, OPTS), OPTS)).toEqual(state);
  });

  it('keeps two grids apart with a prefix', () => {
    const a = { ...OPTS, prefix: 'a.' };
    const out = writeGridState(new URLSearchParams('page=5'), { page: 2, pageSize: 25, sort: null, cursor: null, filters: { q: 'x' } }, a);
    expect(Object.fromEntries(out)).toEqual({ page: '5', 'a.page': '2', 'a.q': 'x' });
    expect(readGridState(out, OPTS).page).toBe(5);
  });

  it('cycles the sort of a column: ascending, descending, none', () => {
    expect(nextSort(null, 'name')).toEqual({ key: 'name', dir: 'asc' });
    expect(nextSort({ key: 'name', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'desc' });
    expect(nextSort({ key: 'name', dir: 'desc' }, 'name')).toBeNull();
    expect(nextSort({ key: 'name', dir: 'desc' }, 'createdAt')).toEqual({ key: 'createdAt', dir: 'asc' });
  });

  it('goes back to the first page on a filter change', () => {
    const s = withFilter({ page: 3, pageSize: 25, sort: null, cursor: 'c', filters: { q: 'a' } }, 'q', '');
    expect(s).toEqual({ page: 1, pageSize: 25, sort: null, cursor: null, filters: {} });
    const two = withFilters({ page: 3, pageSize: 25, sort: null, cursor: 'c', filters: { q: 'a', from: '1' } }, { from: '', to: '9' });
    expect(two).toEqual({ page: 1, pageSize: 25, sort: null, cursor: null, filters: { q: 'a', to: '9' } });
  });
});

describe('column layout', () => {
  const cols = [{ key: 'a' }, { key: 'b', hidden: true }, { key: 'c' }];

  it('uses the column defaults without a saved layout', () => {
    expect(applyLayout(cols, null).map((c) => [c.key, c.visible])).toEqual([
      ['a', true],
      ['b', false],
      ['c', true],
    ]);
  });

  it('applies the saved order and hidden set, drops gone keys and puts new keys last', () => {
    const out = applyLayout(cols, { order: ['c', 'gone', 'a'], hidden: ['a'] });
    expect(out.map((c) => [c.key, c.visible])).toEqual([
      ['c', true],
      ['a', false],
      ['b', false],
    ]);
  });

  it('shows the default columns for a layout that hides every column', () => {
    expect(applyLayout(cols, { order: ['c', 'b', 'a'], hidden: ['a', 'b', 'c'] }).map((c) => [c.key, c.visible])).toEqual([
      ['c', true],
      ['b', false],
      ['a', true],
    ]);
  });

  it('draws the default columns for the layout that a restore saves', () => {
    expect(applyLayout(cols, DEFAULT_LAYOUT)).toEqual(applyLayout(cols, null));
    expect([null, DEFAULT_LAYOUT, { order: ['a'], hidden: [] }].map(isChangedLayout)).toEqual([false, false, true]);
  });

  it('keeps the last visible column', () => {
    const all = applyLayout(cols, { order: ['a', 'b', 'c'], hidden: ['b', 'c'] });
    expect(hiddenAfter(all, 'a', 'hide')).toEqual(['b', 'c']);
    expect(hiddenAfter(all, 'c', 'show')).toEqual(['b']);
  });

  it('moves a key up and down the order', () => {
    expect(movedKey(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(movedKey(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });

  it('checks the shape of a stored layout', () => {
    expect(isColumnLayout({ order: ['a'], hidden: [] })).toBe(true);
    expect(isColumnLayout({ order: 'a', hidden: [] })).toBe(false);
    expect(isColumnLayout(null)).toBe(false);
  });

  it('accepts saved widths of positive numbers only', () => {
    expect(isColumnLayout({ order: ['a'], hidden: [], widths: { a: 120 } })).toBe(true);
    expect(isColumnLayout({ order: ['a'], hidden: [], widths: { a: -4 } })).toBe(false);
    expect(isColumnLayout({ order: ['a'], hidden: [], widths: [120] })).toBe(false);
  });
});

describe('column widths', () => {
  it('holds a width between the column minimum and the maximum', () => {
    expect(clampWidth(20)).toBe(COLUMN_WIDTH.min);
    expect(clampWidth(90, 100)).toBe(100);
    expect(clampWidth(5000)).toBe(COLUMN_WIDTH.max);
    expect(clampWidth(150.6)).toBe(151);
  });

  it('sets and removes one width and drops an empty width map', () => {
    const set = withWidth({ order: ['a', 'b'], hidden: [] }, 'a', 200);
    expect(set).toEqual({ order: ['a', 'b'], hidden: [], widths: { a: 200 } });
    expect(withWidth(set, 'a', null)).toEqual({ order: ['a', 'b'], hidden: [] });
  });
});
