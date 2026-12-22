import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/radio-group.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/radio-group.tsx';

describe.each(serverKits(solidCases, reactCases))('RadioGroup (%s kit)', (_kit, render) => {
  it('names a radio by its label and describes it by its hint', () => {
    const doc = render('radios');
    const [monthly, yearly] = [...doc.querySelectorAll('input')];
    const texts = ['aria-labelledby', 'aria-describedby'].map((name) => byId(doc, monthly?.getAttribute(name) ?? null).textContent);
    expect(texts).toEqual(['Monthly', '19 EUR a month']);
    expect(yearly?.hasAttribute('aria-describedby')).toBe(false);
  });

  it('marks the group invalid and describes it by its error', () => {
    const doc = render('radios');
    const group = one(doc, 'fieldset');
    expect([group.getAttribute('role'), group.getAttribute('aria-invalid'), byId(doc, group.getAttribute('aria-describedby')).textContent]).toEqual(['radiogroup', 'true', 'Choose one.']);
    expect(group.className).toBe('lw-radio-group lw-radio-group--horizontal');
  });
});
