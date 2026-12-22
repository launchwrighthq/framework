import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/check-inputs.tsx';
import { cases as solidCases } from '../../support/solid/check-inputs.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('Checkbox and Toggle (%s kit)', (_kit, mount) => {
  it('sets the mixed state and the invalid state of a checkbox', async () => {
    unmount = await mount('mixed', container);
    const box = $<HTMLInputElement>('.lw-checkbox__box');
    expect([box.indeterminate, box.checked, box.getAttribute('aria-invalid')]).toEqual([true, false, 'true']);
  });

  it('marks a switch invalid', async () => {
    unmount = await mount('toggleInvalid', container);
    expect($('[role="switch"]').getAttribute('aria-invalid')).toBe('true');
  });
});
