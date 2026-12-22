// The spinner timing of the button. The unit tests of a DOM project run on fake timers.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUSY_GRACE_MS, BUSY_MIN_MS } from '../../../src/services/machines/busy.mts';
import { log } from '../../support/cases.mts';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/button.tsx';
import { cases as solidCases } from '../../support/solid/button.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  log.length = 0;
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

const click = (selector: string): Promise<void> => act(async () => $(selector).click());
const wait = (ms: number): Promise<void> => act(async () => void vi.advanceTimersByTime(ms));
const spinners = (): number => container.querySelectorAll('.lw-button__spinner').length;

/** The buttons of the busy harness that take the loading flag. */
const BUSY_BUTTONS = 4;

describe.each(kitsOf(solidCases, reactCases))('Button (%s kit)', (_kit, mount) => {
  it('blocks a click at once and shows no spinner for a request under the grace', async () => {
    unmount = await mount('busyHarness', container);
    await click('#flip');
    const save = $<HTMLButtonElement>('.plain');
    expect([save.disabled, save.getAttribute('aria-busy'), spinners()]).toEqual([true, 'true', 0]);
    await wait(BUSY_GRACE_MS - 1);
    await click('#flip');
    await wait(BUSY_GRACE_MS + BUSY_MIN_MS);
    expect([save.disabled, save.getAttribute('aria-busy'), spinners()]).toEqual([false, null, 0]);
  });

  it('shows the spinner after the grace and keeps it, busy, for the least time', async () => {
    unmount = await mount('busyHarness', container);
    await click('#flip');
    await wait(BUSY_GRACE_MS);
    expect(spinners()).toBe(BUSY_BUTTONS);
    await click('#flip');
    await wait(BUSY_MIN_MS - 1);
    await click('.plain');
    expect([spinners(), $<HTMLButtonElement>('.plain').disabled, log]).toEqual([BUSY_BUTTONS, true, []]);
    await wait(1);
    expect([spinners(), $<HTMLButtonElement>('.plain').disabled]).toEqual([0, false]);
  });

  it('hides the spinner at once when the request ran past the least time', async () => {
    unmount = await mount('busyHarness', container);
    await click('#flip');
    await wait(BUSY_GRACE_MS);
    await wait(BUSY_MIN_MS);
    expect(spinners()).toBe(BUSY_BUTTONS);
    await click('#flip');
    expect(spinners()).toBe(0);
  });

  it('puts the spinner in the place of the icon, over a square icon, or into the padding', async () => {
    unmount = await mount('busyHarness', container);
    await click('#flip');
    await wait(BUSY_GRACE_MS);
    expect([$('.with-icon').querySelector('b'), $('.square').querySelector('b')?.tagName]).toEqual([null, 'B']);
    const looks = ['.plain', '.with-icon', '.square'].map((selector) => [...$(selector).classList].filter((name) => name.includes('--busy')));
    expect(looks).toEqual([['lw-button--busy-lead'], [], ['lw-button--busy']]);
  });

  it('turns a busy link off', async () => {
    unmount = await mount('busyHarness', container);
    expect($('.anchor').getAttribute('href')).toBe('/docs');
    await click('#flip');
    expect(['href', 'aria-disabled', 'aria-busy'].map((name) => $('.anchor').getAttribute(name))).toEqual([null, 'true', 'true']);
  });

  it('calls no click handler of a link that is off', async () => {
    unmount = await mount('linkOff', container);
    await click('a');
    expect(log).toEqual([]);
  });
});
