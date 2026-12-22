// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/guarded.tsx';
import { cases as solidCases } from '../../support/solid/guarded.tsx';

describe.each(kitsOf(solidCases, reactCases))('Guarded (%s kit)', (_kit, mount) => {
  let container: HTMLElement;
  let unmount = (): void => undefined;
  const $ = <E extends HTMLElement>(selector: string): E => {
    const el = document.querySelector<E>(selector);
    if (el === null) throw new Error(`no element ${selector}`);
    return el;
  };

  beforeEach(() => {
    container = document.body.appendChild(document.createElement('div'));
  });

  afterEach(() => {
    unmount();
    container.remove();
  });

  it('shows the reason on keyboard focus and hides it on blur', async () => {
    unmount = await mount('guarded', container);
    const wrapper = $('.lw-guarded');
    expect(wrapper.tabIndex).toBe(0);
    await act(async () => wrapper.focus());
    expect($('[role="tooltip"]').hidden).toBe(false);
    await act(async () => wrapper.blur());
    expect($('[role="tooltip"]').hidden).toBe(true);
  });

  it('keeps the reason open when the browser ends the hover of a tap', async () => {
    unmount = await mount('guarded', container);
    const wrapper = $('.lw-guarded');
    const pointer = (type: string, pointerType: string): Promise<void> => act(async () => void wrapper.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: !type.endsWith('leave') })));
    const leave = async (pointerType: string): Promise<void> => {
      // React reads pointerout, Solid reads pointerleave.
      await pointer('pointerout', pointerType);
      await pointer('pointerleave', pointerType);
      await act(async () => void wrapper.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
      await act(async () => void wrapper.dispatchEvent(new MouseEvent('mouseleave')));
    };
    await pointer('pointerdown', 'touch');
    await act(async () => wrapper.click());
    await leave('touch');
    expect($('[role="tooltip"]').hidden).toBe(false);
    await leave('mouse');
    expect($('[role="tooltip"]').hidden).toBe(true);
  });
});
