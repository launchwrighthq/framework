import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/list-group.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/list-group.tsx';

describe.each(serverKits(solidCases, reactCases))('ListGroup (%s kit)', (_kit, render) => {
  it('is a named list that marks the selected row', () => {
    const doc = render('listGroup');
    expect(one(doc, 'ul').getAttribute('aria-label')).toBe('Goals');
    const row = one(doc, 'li.lw-list-group__item--selected');
    expect([row.textContent, row.getAttribute('aria-current')]).toEqual(['Sign-ups240', 'true']);
  });
});
