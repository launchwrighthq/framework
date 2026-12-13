import { describe, expect, it } from 'vitest';
import { consolePage } from '../../../../src/react/index.mts';

describe('consolePage sidebar entries', () => {
  it('refuses an empty parent and a navTabs entry without a tab', () => {
    expect(() => consolePage({ path: '/a', permission: null, nav: { group: 'g', label: 'A', parent: '' } })).toThrow(/empty "parent" or "tab"/);
    expect(() => consolePage({ path: '/a', permission: null, navTabs: [{ group: 'g', label: 'A' } as never] })).toThrow(/needs a "tab"/);
  });
});
