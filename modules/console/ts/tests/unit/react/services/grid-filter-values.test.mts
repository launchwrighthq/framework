import { describe, expect, it } from 'vitest';
import { english } from '../../../../src/react/index.mts';
import { activeFilters, changedFilters, clearFilter, filterKeysOf, type FilterWords, filterWord, numberRangePatch, patched } from '../../../../src/react/services/grid-filter-values.mts';
import type { GridFilter } from '../../../../src/react/services/grid-types.mts';

const status: GridFilter = { key: 'status', label: 'Status', type: 'multi', options: [{ value: 'a', label: 'Active' }, { value: 'b', label: 'Blocked' }] };
const orders: GridFilter = { key: 'orders', label: 'Orders', type: 'number-range', min: 0, max: 5000 };
const joined: GridFilter = { key: 'joined', label: 'Joined', type: 'date-range' };
const staff: GridFilter = { key: 'staff', label: 'Staff', type: 'boolean' };
const FILTERS = [status, orders, joined, staff];
const WORDS: FilterWords = { t: english, locale: 'en-US', dates: (_, from, to) => (from === undefined && to === undefined ? null : `${from}..${to}`) };

describe('grid filter values', () => {
  it('gives a range two URL keys and every other type one', () => {
    expect(FILTERS.flatMap(filterKeysOf)).toEqual(['status', 'ordersFrom', 'ordersTo', 'joinedFrom', 'joinedTo', 'staff']);
    expect(clearFilter(orders)).toEqual({ ordersFrom: '', ordersTo: '' });
  });

  it('drops the empty values of a patch', () => {
    expect(patched({ status: 'a', staff: 'true' }, { status: '', ordersFrom: '1' })).toEqual({ staff: 'true', ordersFrom: '1' });
  });

  it('counts a range with two changed ends as one changed filter', () => {
    expect(changedFilters(FILTERS, { status: 'a' }, { status: 'a', ordersFrom: '1', ordersTo: '9' })).toBe(1);
    expect(changedFilters(FILTERS, { status: 'a' }, { ordersFrom: '1' })).toBe(2);
    expect(changedFilters(FILTERS, { status: 'a' }, { status: 'a' })).toBe(0);
  });

  it('moves a typed number to the bound and refuses ends in the wrong order', () => {
    expect(numberRangePatch(orders, '-4', '9000')).toEqual({ ordersFrom: '0', ordersTo: '5000' });
    expect(numberRangePatch(orders, '', '20')).toEqual({ ordersFrom: '', ordersTo: '20' });
    expect(numberRangePatch(orders, '30', '20')).toBeNull();
  });

  it('gives one chip per value of a multi filter, and each chip removes its own value', () => {
    const chips = activeFilters(FILTERS, { status: 'a,b', ordersFrom: '1200' }, WORDS);
    expect(chips).toEqual([
      { id: 'status:a', label: 'Status', value: 'Active', remove: { status: 'b' } },
      { id: 'status:b', label: 'Status', value: 'Blocked', remove: { status: 'a' } },
      { id: 'orders', label: 'Orders', value: '1,200 or more', remove: { ordersFrom: '', ordersTo: '' } },
    ]);
  });

  it('words the value on a trigger, and the count of a multi filter with more than one', () => {
    expect(filterWord(status, { status: 'b' }, WORDS)).toBe('Blocked');
    expect(filterWord(status, { status: 'a,b' }, WORDS)).toBe('2');
    expect(filterWord(status, {}, WORDS)).toBeNull();
    expect(filterWord(orders, { ordersFrom: '1', ordersTo: '20' }, WORDS)).toBe('1 to 20');
    expect(filterWord(orders, { ordersTo: '20' }, WORDS)).toBe('20 or less');
    expect(filterWord(staff, { staff: 'false' }, WORDS)).toBe('No');
  });
});
