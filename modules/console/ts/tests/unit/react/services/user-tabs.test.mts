// The user tab registry: the id rule, and the tabs an operator sees in tab order.
import { describe, expect, it } from 'vitest';
import { defineUserTab, visibleUserTabs } from '../../../../src/react/index.mts';

const component = () => null;

describe('defineUserTab', () => {
  it('refuses an id that is not lower case words', () => {
    expect(() => defineUserTab({ id: 'Modals Tab', label: 'Modals', component })).toThrow(/User tab id "Modals Tab" is not valid/);
  });

  it('defaults the order to 100 and the leaf to none', () => {
    expect(defineUserTab({ id: 'notes', label: 'Notes', component })).toMatchObject({ order: 100, permission: null });
  });
});

describe('visibleUserTabs', () => {
  it('keeps the tabs of installed modules and held leaves in tab order, the later of one id winning', () => {
    const late = defineUserTab({ id: 'late', label: 'Late', order: 90, component });
    const early = defineUserTab({ id: 'early', label: 'Early', module: 'auth', order: 5, component });
    const hidden = defineUserTab({ id: 'hidden', label: 'Hidden', module: 'auth', permission: 'notes.read', component });
    const absent = defineUserTab({ id: 'absent', label: 'Absent', module: 'modals', component });
    const replaced = defineUserTab({ id: 'late', label: 'Late again', order: 1, component });
    const tabs = visibleUserTabs([late, early, hidden, absent, replaced], (p) => p === null, ['auth']);
    expect(tabs.map((t) => t.label)).toEqual(['Late again', 'Early']);
  });
});
