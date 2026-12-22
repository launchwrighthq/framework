import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/guarded.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/guarded.tsx';

describe.each(serverKits(solidCases, reactCases))('Guarded (%s kit)', (_kit, render) => {
  it('describes the control with its reason', () => {
    const doc = render('guarded');
    expect(one(doc, '.lw-guarded').getAttribute('aria-describedby')).toBe(one(doc, '[role="tooltip"]').id);
    expect(one(doc, '[role="tooltip"]').textContent).toBe('Ask an owner');
  });

  it('draws only the control without a reason', () => {
    expect(render('allowed').body.children[0]?.tagName).toBe('BUTTON');
  });
});
