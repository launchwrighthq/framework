import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/empty-state.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/empty-state.tsx';

describe.each(serverKits(solidCases, reactCases))('EmptyState with a code (%s kit)', (_kit, render) => {
  it('shows the code in place of the icon, and the second action after the first', () => {
    const doc = render('code');
    expect(one(doc, '.lw-empty-state__code').textContent).toBe('404');
    expect(doc.querySelector('svg')).toBeNull();
    expect(Array.from(doc.querySelectorAll('.lw-empty-state__actions > a')).map((el) => el.textContent)).toEqual(['Start', 'Help']);
  });
});
