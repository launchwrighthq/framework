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
});
