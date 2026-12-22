import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/selects.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/selects.tsx';

describe.each(serverKits(solidCases, reactCases))('the selects (%s kit)', (_kit, render) => {
  it('Select: the native element holds the groups and the any row, and the list is closed', () => {
    const doc = render('select');
    const select = one(doc, 'select#role');
    expect(Array.from(select.querySelectorAll('optgroup')).map((group) => [group.getAttribute('label'), group.children.length])).toEqual([
      ['Full access', 2],
      ['Limited access', 2],
    ]);
    expect(select.querySelector('option')?.textContent).toBe('Any role');
    expect([select.getAttribute('name'), select.getAttribute('aria-expanded'), doc.querySelector('[role="listbox"]')]).toEqual(['role', 'false', null]);
  });

  it('Select: with multiple it stays the plain list of the browser', () => {
    const doc = render('plainSelect');
    expect([one(doc, 'select').hasAttribute('aria-expanded'), doc.querySelector('.lw-select__chevron')]).toEqual([false, null]);
  });

  it('SearchableSelect: shows a chip for each value and folds the rest', () => {
    const doc = render('chips');
    expect(Array.from(doc.querySelectorAll('.lw-combobox__chip')).map((chip) => chip.textContent)).toEqual(['Owner', 'Editor', '+1']);
    expect(one(doc, '.lw-combobox__fold').getAttribute('title')).toBe('Viewer');
    expect(one(doc, '.lw-combobox__remove').getAttribute('aria-label')).toBe('Remove Owner');
    expect(one(doc, '#roles').getAttribute('aria-describedby')).toBe('roles-chips');
  });

  it('ToggleGroup: names an icon item and marks an unavailable one', () => {
    const icon = one(render('icons'), 'button');
    expect([icon.getAttribute('aria-label'), icon.getAttribute('aria-pressed'), icon.textContent]).toEqual(['Line chart', 'true', '']);
    const live = Array.from(render('toggle').querySelectorAll('button')).at(-1) as Element;
    expect([live.textContent, live.getAttribute('aria-disabled'), live.hasAttribute('disabled')]).toEqual(['Live', 'true', false]);
  });
});
