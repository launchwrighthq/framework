import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf, type } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/text-input.tsx';
import { cases as solidCases } from '../../support/solid/text-input.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
});

function $<E extends HTMLElement = HTMLElement>(selector: string): E {
  const el = container.querySelector<E>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
}

const counts = (): Array<[string | null, string | undefined]> => [...container.querySelectorAll<HTMLElement>('.lw-field__count')].map((el) => [el.textContent, el.dataset['over']]);

describe.each(kitsOf(solidCases, reactCases))('Input and Textarea (%s kit)', (_kit, mount) => {
  it('counts the text as typed and marks a text over the limit', async () => {
    unmount = await mount('counted', container);
    await type($<HTMLInputElement>('#subject'), 'abcdef');
    await type($<HTMLTextAreaElement>('#notes'), 'ab');
    expect(counts()).toEqual([
      ['6/5', 'true'],
      ['2/5', undefined],
    ]);
  });

  it('keeps the input and its focus when an addon appears', async () => {
    unmount = await mount('addonHarness', container);
    const input = $<HTMLInputElement>('#mail');
    input.focus();
    await type(input, 'a');
    expect($('.lw-input__control--framed .lw-input__end i')).toBeTruthy();
    expect([$('#mail') === input, document.activeElement === input, counts()]).toEqual([true, true, [['1/4', undefined]]]);
  });

  it('empties a search with its clear button and gives the field the focus', async () => {
    unmount = await mount('search', container);
    expect(container.querySelectorAll('.lw-input__clear')).toHaveLength(1);
    await act(async () => $('.lw-input__clear').click());
    const field = $<HTMLInputElement>('#free');
    expect([field.value, document.activeElement === field, container.querySelector('.lw-input__clear')]).toEqual(['', true, null]);
    await type(field, 'a');
    expect($('.lw-input__clear').getAttribute('aria-label')).toBe('Clear');
  });

  it('tells the parent that owns the search that it is empty', async () => {
    unmount = await mount('ownedSearch', container);
    await act(async () => $('.lw-input__clear').click());
    expect([$('output').textContent, $<HTMLInputElement>('#owned').value]).toEqual(['', '']);
  });

  it('grows a text area with its text up to its most lines', async () => {
    unmount = await mount('autoGrow', container);
    const field = $<HTMLTextAreaElement>('#grow');
    field.style.cssText = 'line-height: 20px; padding: 0';
    expect([field.rows, field.classList.contains('lw-textarea__field--grow')]).toEqual([1, true]);
    let text = 40;
    Object.defineProperty(field, 'scrollHeight', { get: () => text });
    await type(field, 'two lines');
    const two = parseFloat(field.style.height);
    text = 400;
    await type(field, 'many lines');
    expect([parseFloat(field.style.height) - two, field.style.overflowY]).toEqual([20, 'auto']);
  });
});
