import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/live-pill.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/live-pill.tsx';

describe.each(serverKits(solidCases, reactCases))('LivePill (%s kit)', (_kit, render) => {
  it('shows the count with its word and a live dot', () => {
    const doc = render('livePill');
    expect(one(doc, '.lw-live-pill--on').textContent).toBe('15 online');
    expect(one(doc, '.lw-live-dot').className).toBe('lw-live-dot lw-live-dot--on');
  });

  it('stills the dot at zero', () => {
    expect(one(render('zero'), '.lw-live-pill > .lw-live-dot').className).toBe('lw-live-dot');
  });
});
