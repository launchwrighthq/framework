import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/count-up.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/count-up.tsx';

describe.each(serverKits(solidCases, reactCases))('CountUp (%s kit)', (_kit, render) => {
  it('groups the number in the page locale', () => {
    const doc = render('countUp');
    expect(one(doc, '.lw-count-up').textContent).toBe('1,248');
  });

  it('gives the full number on the server, also when it opens from zero', () => {
    expect(one(render('fromZero'), '.lw-count-up').textContent).toBe('100');
  });
});
