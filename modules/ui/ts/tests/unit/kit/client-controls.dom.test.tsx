import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf, type } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/client-controls.tsx';
import { cases as solidCases } from '../../support/solid/client-controls.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'));
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
});

const $ = <E extends HTMLElement>(selector: string): E => {
  const el = container.querySelector<E>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
};
const click = (el: HTMLElement | undefined): Promise<void> => act(async () => el?.click());

describe.each(kitsOf(solidCases, reactCases))('The client controls (%s kit)', (_kit, mount) => {
  it('picks an option row, and reports a press on the row that is selected', async () => {
    unmount = await mount('languages', container);
    const radios = [...container.querySelectorAll('input')];
    const state = (): unknown[] => [radios.map((radio) => radio.checked), $('output').textContent, $('label:has(.lw-option-row__mark)').textContent];
    expect(state()).toEqual([[true, false], '0', 'English']);
    await click(radios[1]);
    expect(state()).toEqual([[false, true], '1', 'Deutsch']);
    await click(radios[1]);
    expect(state()).toEqual([[false, true], '2', 'Deutsch']);
  });

  it('moves the slider, its text and its fill together', async () => {
    unmount = await mount('slider', container);
    const field = $<HTMLInputElement>('#volume');
    await type(field, '80');
    expect([$('.lw-slider__value').textContent, field.getAttribute('aria-valuetext'), $('.lw-slider__fill').style.width]).toEqual(['80 %', '80 %', '80%']);
  });

  it('opens the list of the picker', async () => {
    unmount = await mount('pickerField', container);
    await click($('#city'));
    expect($('#city').getAttribute('aria-expanded')).toBe('true');
  });
});
