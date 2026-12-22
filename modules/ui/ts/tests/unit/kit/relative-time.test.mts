import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/relative-time.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/relative-time.tsx';

describe.each(serverKits(solidCases, reactCases))('RelativeTime (%s kit)', (_kit, render) => {
  it('gives the exact time in its tooltip', () => {
    const doc = render('exact');
    const time = one(doc, 'time');
    expect([time.textContent, time.hasAttribute('title')]).toEqual(['5 minutes ago', false]);
    expect(byId(doc, time.getAttribute('aria-describedby')).textContent).toBe('22 Dec 2026, 11:54:53 UTC');
  });
});
