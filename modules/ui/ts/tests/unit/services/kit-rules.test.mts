import { describe, expect, it } from 'vitest';
import { filterOptions, pageWindow, relativeTime, timeOf } from '../../../src/index.mts';

describe('pageWindow', () => {
  it.each([
    [1, 1, [1]],
    [1, 5, [1, 2, 'gap', 5]],
    [3, 5, [1, 2, 3, 4, 5]],
    [5, 10, [1, 'gap', 4, 5, 6, 'gap', 10]],
    [10, 10, [1, 'gap', 9, 10]],
    [4, 7, [1, 2, 3, 4, 5, 6, 7]],
  ] as const)('shows page %i of %i as the expected window', (page, pages, expected) => {
    expect(pageWindow(page, pages)).toEqual(expected);
  });

  it('gives no entry for zero pages', () => {
    expect(pageWindow(1, 0)).toEqual([]);
  });
});

describe('relativeTime', () => {
  const now = timeOf('2026-11-13T12:00:00Z');

  it.each([
    ['2026-11-13T11:59:50Z', 'now'],
    ['2026-11-13T11:55:00Z', '5 minutes ago'],
    ['2026-11-13T09:00:00Z', '3 hours ago'],
    ['2026-11-12T12:00:00Z', 'yesterday'],
    ['2026-11-15T12:00:00Z', 'in 2 days'],
  ])('writes %s as %s', (at, text) => {
    expect(relativeTime(timeOf(at), now, 'en')).toBe(text);
  });
});

describe('filterOptions', () => {
  const options = [
    { value: 'zrh', label: 'Zürich' },
    { value: 'ber', label: 'Berlin', keywords: ['BER', 'Germany'] },
    { value: 'bar', label: 'Barcelona' },
  ];

  it('matches without case and accents', () => {
    expect(filterOptions(options, 'zur').map((o) => o.value)).toEqual(['zrh']);
  });

  it('matches every word of the query against the label and keywords', () => {
    expect(filterOptions(options, 'ber germany').map((o) => o.value)).toEqual(['ber']);
    expect(filterOptions(options, 'b').map((o) => o.value)).toEqual(['ber', 'bar']);
  });

  it('keeps every option for an empty query', () => {
    expect(filterOptions(options, '  ')).toHaveLength(3);
  });
});
