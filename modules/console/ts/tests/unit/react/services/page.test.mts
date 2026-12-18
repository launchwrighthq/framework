import { describe, expect, it } from 'vitest';
import { consolePage } from '../../../../src/react/index.mts';

describe('consolePage sidebar entries', () => {
  it('refuses an empty parent and a navTabs entry without a tab', () => {
    expect(() => consolePage({ path: '/a', permission: null, nav: { group: 'g', label: 'A', parent: '' } })).toThrow(/empty "parent" or "tab"/);
    expect(() => consolePage({ path: '/a', permission: null, navTabs: [{ group: 'g', label: 'A' } as never] })).toThrow(/needs a "tab"/);
  });

  it('refuses an icon outside the console set with its code', () => {
    // A JavaScript page file skips the type check, so the meta holds any text.
    expect(() => consolePage({ path: '/a', permission: null, nav: { group: 'g', label: 'A', icon: 'dot' as 'users' } })).toThrow(expect.objectContaining({ code: 'console.icon.unknown' }));
  });

  it('refuses a navCount that is no function', () => {
    expect(() => consolePage({ path: '/a', permission: null, navCount: 3 as never })).toThrow(expect.objectContaining({ code: 'console.page.nav_count' }));
  });
});
