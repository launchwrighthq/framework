// The options and the answers that the select cases of both kits share.
import type { OptionPage, OptionSearch } from '../../src/services/machines/option-source.mts';

export const ROLES = [
  { value: 'owner', label: 'Owner', group: 'Full access', note: 'Every setting', count: 1284 },
  { value: 'admin', label: 'Admin', group: 'Full access', disabled: true },
  { value: 'editor', label: 'Editor', group: 'Limited access' },
  { value: 'viewer', label: 'Viewer', group: 'Limited access' },
];

export const PERIODS = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'live', label: 'Live', unavailable: 'Needs a running job' },
];

/** The calls that the cases got, in order. A test clears it. */
export const calls: string[] = [];

/** Answers a search with two people, and gives one page more. */
export const searchPeople: OptionSearch<{ value: string; label: string }> = (query) => {
  calls.push(`search:${query}`);
  return Promise.resolve([
    { value: 'ada', label: 'Ada' },
    { value: 'bob', label: 'Bob' },
  ]);
};

export const nextPeople: OptionPage<{ value: string; label: string }> = (query, count) => {
  calls.push(`next:${query}:${count}`);
  return Promise.resolve(count === 2 ? [{ value: 'cy', label: 'Cy' }] : []);
};
