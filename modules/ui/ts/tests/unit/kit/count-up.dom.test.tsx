import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENING_COUNT_MS } from '../../../src/services/machines/count-up.mts';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/count-up.tsx';
import { cases as solidCases } from '../../support/solid/count-up.tsx';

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

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'matchMedia');
});

describe.each(kitsOf(solidCases, reactCases))('CountUp from zero (%s kit)', (_kit, mount) => {
  it('starts at zero and lands on the value', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false }) });
    unmount = await mount('fromZero', container);
    expect(find('.lw-count-up').textContent).toBe('0');
    await act(async () => void vi.advanceTimersByTime(OPENING_COUNT_MS / 2));
    const half = Number(find('.lw-count-up').textContent);
    expect(half > 0 && half < 100).toBe(true);
    await act(async () => void vi.advanceTimersByTime(OPENING_COUNT_MS));
    expect(find('.lw-count-up').textContent).toBe('100');
  });

  it('shows the value at once under reduced motion', async () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: true }) });
    unmount = await mount('fromZero', container);
    expect(find('.lw-count-up').textContent).toBe('100');
  });
});
