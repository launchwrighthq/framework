import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf, type } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/field.tsx';
import { cases as solidCases } from '../../support/solid/field.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('Field (%s kit)', (_kit, mount) => {
  it('shows an error in the same live line and keeps the control and its focus', async () => {
    unmount = await mount('errorHarness', container);
    const input = $<HTMLInputElement>('input');
    const line = $('.lw-field__message');
    input.focus();
    expect([line.textContent, input.getAttribute('aria-describedby')]).toEqual(['Where you live.', 'city-hint']);
    await type(input, 'Rome');
    expect([$('input') === input, document.activeElement === input, $('.lw-field__message') === line]).toEqual([true, true, true]);
    expect([line.textContent, input.getAttribute('aria-describedby'), input.getAttribute('aria-invalid')]).toEqual(['Too long', 'city-error', 'true']);
    await type(input, 'Ro');
    expect([line.textContent, input.hasAttribute('aria-invalid')]).toEqual(['Where you live.', false]);
  });
});
