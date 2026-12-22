import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kitsOf, press } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/client-content.tsx';
import { cases as solidCases } from '../../support/solid/client-content.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'));
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
  vi.useRealTimers();
});

const all = <E extends HTMLElement>(selector: string): E[] => [...container.querySelectorAll<E>(selector)];
const $ = <E extends HTMLElement>(selector: string): E => {
  const el = container.querySelector<E>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
};
const click = (el: HTMLElement | undefined): Promise<void> => act(async () => el?.click());
const pass = (ms: number): Promise<void> => act(async () => void vi.advanceTimersByTime(ms));
const open = (): Array<string | null> => all('button').map((header) => header.getAttribute('aria-expanded'));

describe.each(kitsOf(solidCases, reactCases))('Accordion (%s kit)', (_kit, mount) => {
  it('folds the open section when another opens', async () => {
    unmount = await mount('accordion', container);
    await click(all('button')[2]);
    expect([open(), all('.lw-accordion__panel').map((panel) => panel.hidden)]).toEqual([
      ['false', 'false', 'true'],
      [true, true, false],
    ]);
  });

  it('keeps the other sections open with multiple', async () => {
    unmount = await mount('accordionMultiple', container);
    await click(all('button')[2]);
    expect(open()).toEqual(['true', 'false', 'true']);
  });

  it('keeps the state that its parent owns', async () => {
    unmount = await mount('accordionOwned', container);
    await click(all('button')[0]);
    expect(open()).toEqual(['false', 'false', 'true']);
  });

  it('moves the focus between the enabled headers with the arrow keys, Home and End', async () => {
    unmount = await mount('accordion', container);
    const headers = all('button');
    headers[0]?.focus();
    const path: number[] = [];
    for (const key of ['ArrowDown', 'ArrowDown', 'End', 'Home', 'ArrowUp']) {
      await press(key);
      path.push(headers.indexOf(document.activeElement as HTMLElement));
    }
    expect(path).toEqual([2, 0, 2, 0, 2]);
  });
});

describe.each(kitsOf(solidCases, reactCases))('AppLoader and Countdown (%s kit)', (_kit, mount) => {
  it('shows the loader after its delay and keeps it for the least time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    unmount = await mount('wait', container);
    const phase = (): string | undefined => $('[role="status"]').dataset['phase'];
    expect(phase()).toBe('hidden');
    await pass(100);
    expect([phase(), $('.lw-app-loader__label').textContent]).toEqual(['shown', 'Loading']);
    await click($('button'));
    await pass(299);
    expect(phase()).toBe('shown');
    await pass(1);
    expect(phase()).toBe('leaving');
    await pass(200);
    expect([phase(), $('[role="status"]').childElementCount]).toEqual(['hidden', 0]);
  });

  it('counts down to the end text and reports the end once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.UTC(2030, 0, 1) });
    unmount = await mount('sale', container);
    const left = (): string | null => $('[role="timer"]').getAttribute('aria-label');
    expect(left()).toBe('0 hours, 0 minutes, 2 seconds');
    await pass(1000);
    expect(left()).toBe('0 hours, 0 minutes, 1 second');
    await pass(1000);
    await pass(5000);
    expect(container.textContent).toBe('Over1');
  });
});
