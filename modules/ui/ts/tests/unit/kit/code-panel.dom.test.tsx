import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf, press } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/code-panel.tsx';
import { cases as solidCases } from '../../support/solid/code-panel.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('CodePanel with tabs (%s kit)', (_kit, mount) => {
  const shown = (): Array<string | null> => Array.from(container.querySelectorAll('[role="tabpanel"]:not([hidden])')).map((el) => el.textContent);

  it('shows and copies the open tab', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void written.push(text) } });
    unmount = await mount('tabs', container);
    expect(find('figure').getAttribute('aria-label')).toBe('List the users');
    expect(shown()).toEqual(["fetch('/v1/users')"]);
    await act(async () => find('[role="tab"][aria-selected="true"]').focus());
    await press('Home');
    expect(shown()).toEqual(['curl /v1/users']);
    await act(async () => find('.lw-copy-button').click());
    expect(written).toEqual(['curl /v1/users']);
    Reflect.deleteProperty(navigator, 'clipboard');
  });
});
