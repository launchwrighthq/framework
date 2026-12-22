import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf, press, type } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/tabs.tsx';
import { cases as solidCases } from '../../support/solid/tabs.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('Tabs (%s kit)', (_kit, mount) => {
  const selected = (): string | undefined => find('[role="tab"][aria-selected="true"]').textContent ?? undefined;

  it('move with the up and down arrows only when vertical', async () => {
    unmount = await mount('vertical', container);
    expect(find('[role="tablist"]').getAttribute('aria-orientation')).toBe('vertical');
    await act(async () => find('[role="tab"]').focus());
    await press('ArrowDown');
    expect([selected(), document.activeElement?.textContent]).toEqual(['Billing', 'Billing']);
    await press('ArrowUp');
    expect(selected()).toBe('General');
    unmount();
    unmount = await mount('pills', container);
    await act(async () => find('[role="tab"]').focus());
    await press('ArrowDown');
    expect(selected()).toBe('General');
  });

  it('keep the state of an opened panel with keepPanels, and mount a panel on its first opening', async () => {
    unmount = await mount('keep', container);
    expect(container.querySelectorAll('input')).toHaveLength(1);
    const field = find<HTMLInputElement>('input');
    await type(field, 'draft');
    await act(async () => find('[role="tab"]').focus());
    await press('ArrowRight');
    expect(container.querySelectorAll('input')).toHaveLength(2);
    expect(field.closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true);
    await press('ArrowLeft');
    expect([find('input') === field, field.value]).toEqual([true, 'draft']);
  });

  it('mount only the selected panel without keepPanels', async () => {
    unmount = await mount('drop', container);
    await act(async () => find('[role="tab"]').focus());
    await press('ArrowRight');
    expect(Array.from(container.querySelectorAll('input')).map((el) => el.getAttribute('aria-label'))).toEqual(['Billing']);
  });
});
