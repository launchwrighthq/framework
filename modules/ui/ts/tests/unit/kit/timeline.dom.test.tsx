import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases, opened as reactCalls } from '../../support/react/timeline.tsx';
import { cases as solidCases, opened as solidCalls } from '../../support/solid/timeline.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('Timeline row (%s kit)', (kit, mount) => {
  const calls: unknown[] = kit === 'solid' ? solidCalls : reactCalls;

  it('is a button only for an event with onOpen', async () => {
    calls.length = 0;
    unmount = await mount('flat', container);
    expect(container.querySelectorAll('button')).toHaveLength(1);
    await act(async () => find('button').click());
    expect(calls).toEqual(['refund']);
  });
});
