import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf, press, type } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/number-field.tsx';
import { cases as solidCases } from '../../support/solid/number-field.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('NumberField (%s kit)', (_kit, mount) => {
  it('steps with the arrow keys and the page keys, inside the limits', async () => {
    unmount = await mount('numberHarness', container);
    const input = $<HTMLInputElement>('#term');
    input.focus();
    const seen: string[] = [];
    for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageUp', 'PageDown', 'PageDown', 'ArrowDown', 'a']) {
      await press(key);
      seen.push(input.value);
    }
    expect(seen).toEqual(['15', '14', '20', '20', '10', '1', '1', '1']);
  });

  it('steps with the buttons and keeps an emptied field empty', async () => {
    unmount = await mount('numberHarness', container);
    const input = $<HTMLInputElement>('#term');
    await act(async () => $('[aria-label="Increase"]').click());
    expect(input.value).toBe('15');
    await type(input, '');
    expect(input.value).toBe('');
    await act(async () => $('[aria-label="Decrease"]').click());
    expect(input.value).toBe('1');
  });
});
