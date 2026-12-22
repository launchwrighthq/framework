import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/separator.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/separator.tsx';

describe.each(serverKits(solidCases, reactCases))('Separator (%s kit)', (_kit, render) => {
  it('gives a semantic line its role and its orientation', () => {
    const doc = render('separator');
    expect(one(doc, '[role="separator"]').getAttribute('aria-orientation')).toBe('vertical');
  });
});
