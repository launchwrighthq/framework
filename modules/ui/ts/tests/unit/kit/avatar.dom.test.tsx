import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/avatar.tsx';
import { cases as solidCases } from '../../support/solid/avatar.tsx';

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

const find = <E extends HTMLElement>(selector: string): E => {
  const el = container.querySelector<E>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
};

describe.each(kitsOf(solidCases, reactCases))('Avatar image (%s kit)', (_kit, mount) => {
  it('gives way to the initials with the same name when it does not load', async () => {
    unmount = await mount('image', container);
    await act(async () => void find('img').dispatchEvent(new Event('error')));
    expect(container.querySelector('img')).toBeNull();
    const avatar = find('[role="img"]');
    expect([avatar.getAttribute('aria-label'), avatar.textContent, avatar.className]).toEqual(['Ada Lovelace', 'AL', 'lw-avatar lw-avatar--xs']);
  });
});
