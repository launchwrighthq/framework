import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/text-input.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/text-input.tsx';

describe.each(serverKits(solidCases, reactCases))('Input (%s kit)', (_kit, render) => {
  it('puts the addons around the field, in reading order', () => {
    const control = one(render('addons'), '.lw-input__control');
    expect(control.className).toBe('lw-input__control lw-input__control--framed lw-input__control--lg');
    expect([...control.children].map((el) => el.className.split(' ')[0])).toEqual(['lw-input__prefix', 'lw-input__icon', 'lw-input__field', 'lw-input__end', 'lw-input__suffix']);
  });

  it('gives a number as the native size', () => {
    const input = one(render('nativeSize'), 'input');
    expect([input.getAttribute('size'), input.className.trim()]).toEqual(['4', 'lw-input__field']);
  });

  it('counts the first text of an input and of a text area', () => {
    const counts = [...render('counted').querySelectorAll('.lw-field__count')].map((el) => el.textContent);
    expect(counts).toEqual(['3/5', '0/5']);
  });
});
