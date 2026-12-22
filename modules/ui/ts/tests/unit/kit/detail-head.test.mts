import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/detail-head.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/detail-head.tsx';

describe.each(serverKits(solidCases, reactCases))('DetailHead (%s kit)', (_kit, render) => {
  it('shows the title as a heading and each fact', () => {
    const doc = render('detailHead');
    expect(one(doc, 'h2').textContent).toBe('Northwind Studio');
    expect([one(doc, 'dt').textContent, one(doc, 'dd').textContent]).toEqual(['Owner', 'Dana Novak']);
  });

  it('names the copy button after its fact', () => {
    const doc = render('copy');
    expect(one(doc, 'dd button').textContent).toBe('Copy Client ID');
    expect(one(doc, 'dd > span').className).toBe('lw-detail-head__value lw-detail-head__value--copy');
  });
});
