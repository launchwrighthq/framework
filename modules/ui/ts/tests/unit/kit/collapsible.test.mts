import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/collapsible.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/collapsible.tsx';

describe.each(serverKits(solidCases, reactCases))('Collapsible (%s kit)', (_kit, render) => {
  it('names the panel that its header button controls', () => {
    const doc = render('collapsible');
    const trigger = one(doc, 'button');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(byId(doc, trigger.getAttribute('aria-controls')).textContent).toBe('Body');
    expect(one(doc, 'button > .lw-collapsible__end').textContent).toBe('4');
  });
});
