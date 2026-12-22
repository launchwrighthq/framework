import { expect, it } from 'vitest';
import { enabledRows, flipValue, optionSections } from '../../../src/services/option-rows.mts';

const row = (value: string, group?: string) => (group === undefined ? { value, label: value } : { value, label: value, group });

it('splits the options into runs of one group and keeps the index of the first row', () => {
  const sections = optionSections([row('a'), row('b', 'X'), row('c', 'X'), row('d', 'Y'), row('e', 'X')]);
  expect(sections.map((s) => [s.heading, s.from, s.rows.length])).toEqual([
    [undefined, 0, 1],
    ['X', 1, 2],
    ['Y', 3, 1],
    ['X', 4, 1],
  ]);
});

it('keeps the any row apart from options without a group', () => {
  expect(optionSections([row(''), row('a'), row('b')], { anyRow: true }).map((s) => s.rows.length)).toEqual([1, 2]);
});

it('adds and removes a value, and lists the rows that can be chosen', () => {
  expect([flipValue(['a'], 'b'), flipValue(['a', 'b'], 'a')]).toEqual([['a', 'b'], ['b']]);
  expect(enabledRows([row('a'), { ...row('b'), disabled: true }, row('c')])).toEqual([0, 2]);
});
