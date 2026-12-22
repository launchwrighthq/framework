import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/number-field.tsx';
import { byId, one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/number-field.tsx';

describe.each(serverKits(solidCases, reactCases))('NumberField (%s kit)', (_kit, render) => {
  it('labels a number input and describes it by its hint and its unit', () => {
    const doc = render('numberField');
    const input = one(doc, 'input[type="number"]');
    expect(one(doc, 'label').getAttribute('for')).toBe(input.id);
    const texts = (input.getAttribute('aria-describedby') ?? '').split(' ').map((id) => byId(doc, id).textContent);
    expect([input.getAttribute('value'), input.getAttribute('inputmode'), texts]).toEqual(['14', 'numeric', ['1 to 90.', 'days']]);
  });

  it('turns a step button off at its limit', () => {
    const buttons = [...render('atMinimum').querySelectorAll('button')].map((el) => [el.getAttribute('aria-label'), el.hasAttribute('disabled')]);
    expect(buttons).toEqual([
      ['Decrease', true],
      ['Increase', false],
    ]);
  });
});
