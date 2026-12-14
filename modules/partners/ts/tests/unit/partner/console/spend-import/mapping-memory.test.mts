import { describe, expect, it } from 'vitest';
import {
  type ImportStorage,
  recallMapping,
  recallSelection,
  rememberMapping,
  rememberSelection,
} from '../../../../../src/partner/console/spend-import/mapping-memory.mts';

function memoryStorage(): ImportStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
}

describe('recallMapping', () => {
  it('gives back the mapping remembered for the same headers in another case', () => {
    const storage = memoryStorage();
    rememberMapping(storage, ['Date', 'Spent'], { day: 0, spend: 1 });
    expect(recallMapping(storage, ['DATE', 'spent'])).toEqual({ day: 0, spend: 1 });
  });

  it('reads a mapping whose column is past the headers as nothing', () => {
    const storage = memoryStorage();
    rememberMapping(storage, ['Date', 'Spent'], { day: 0, spend: 4 });
    expect(recallMapping(storage, ['Date', 'Spent'])).toBeNull();
  });

  it('reads a hand-edited entry that is not JSON as nothing', () => {
    const storage = memoryStorage();
    rememberMapping(storage, ['Date', 'Spent'], { day: 0, spend: 1 });
    for (const key of storage.values.keys()) storage.values.set(key, '{day:');
    expect(recallMapping(storage, ['Date', 'Spent'])).toBeNull();
  });
});

describe('recallSelection', () => {
  it('gives back the campaigns and ad sets chosen for a campaign', () => {
    const storage = memoryStorage();
    const selection = { campaigns: ['Autumn podcasts'], adSets: { 'Autumn podcasts': ['Broad 25-44'] } };
    rememberSelection(storage, 'c1', selection);
    expect([recallSelection(storage, 'c1'), recallSelection(storage, 'c2')]).toEqual([selection, null]);
  });
});
