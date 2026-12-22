import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases, picked as reactCalls } from '../../support/react/stepper.tsx';
import { cases as solidCases, picked as solidCalls } from '../../support/solid/stepper.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('Stepper with onPick (%s kit)', (kit, mount) => {
  const calls: unknown[] = kit === 'solid' ? solidCalls : reactCalls;

  it('has a button for each done step only, which gives its index', async () => {
    calls.length = 0;
    unmount = await mount('pick', container);
    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons.map((el) => el.textContent)).toEqual(['Account', 'Plan']);
    await act(async () => buttons[1]?.click());
    expect(calls).toEqual([1]);
  });
});
