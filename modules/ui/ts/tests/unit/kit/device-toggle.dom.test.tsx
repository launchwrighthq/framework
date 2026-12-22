import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf, press } from '../../support/kits.mts';
import { cases as reactCases, devices as reactCalls } from '../../support/react/device-toggle.tsx';
import { cases as solidCases, devices as solidCalls } from '../../support/solid/device-toggle.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('DeviceToggle (%s kit)', (kit, mount) => {
  const calls: unknown[] = kit === 'solid' ? solidCalls : reactCalls;

  it('picks and focuses the next device with the arrow keys, and wraps', async () => {
    calls.length = 0;
    unmount = await mount('deviceToggle', container);
    await act(async () => find('button').focus());
    await press('ArrowRight');
    expect([calls.at(-1), document.activeElement?.getAttribute('aria-label')]).toEqual(['tablet', 'Tablet']);
    await press('ArrowLeft');
    expect(calls.at(-1)).toBe('desktop');
    await press('Home');
    expect(calls).toEqual(['tablet', 'desktop']);
  });
});
