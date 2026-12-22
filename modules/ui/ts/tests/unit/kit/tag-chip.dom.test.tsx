import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases, tagCalls as reactCalls } from '../../support/react/tag-chip.tsx';
import { cases as solidCases, tagCalls as solidCalls } from '../../support/solid/tag-chip.tsx';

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

describe.each(kitsOf(solidCases, reactCases))('TagChip buttons (%s kit)', (kit, mount) => {
  const calls: unknown[] = kit === 'solid' ? solidCalls : reactCalls;

  it('call their action and keep the click from the row around the chip', async () => {
    calls.length = 0;
    unmount = await mount('buttons', container);
    for (const button of container.querySelectorAll('button')) await act(async () => button.click());
    expect(calls).toEqual(['pick', 'remove', 'add']);
  });
});
