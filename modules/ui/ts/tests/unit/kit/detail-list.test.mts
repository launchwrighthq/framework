import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/detail-list.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/detail-list.tsx';

describe.each(serverKits(solidCases, reactCases))('DetailList (%s kit)', (_kit, render) => {
  it('pairs each label with its value', () => {
    const doc = render('detailList');
    expect([one(doc, 'dl > div > dt').textContent, one(doc, 'dl > div > dd').textContent]).toEqual(['Owner', 'Dana Novak']);
  });

  it('says that a value is missing, and keeps a zero', () => {
    const values = Array.from(render('empty').querySelectorAll('dd'));
    expect(values.map((el) => [el.textContent, el.classList.contains('lw-detail-list__value--empty')])).toEqual([
      ['Not set', true],
      ['0', false],
      ['Not set', true],
    ]);
  });
});
