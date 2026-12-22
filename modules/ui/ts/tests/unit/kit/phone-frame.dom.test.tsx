import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/phone-frame.tsx';
import { cases as solidCases } from '../../support/solid/phone-frame.tsx';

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

/** The width of every element: jsdom has no layout. */
let column = 0;
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => column });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

describe.each(kitsOf(solidCases, reactCases))('PhoneFrame and DesktopFrame (%s kit)', (_kit, mount) => {
  it('scale to half in a column of half their width', async () => {
    column = 170;
    unmount = await mount('phoneFrame', container);
    expect([find('.lw-phone-frame__device').style.transform, find('.lw-phone-frame__stage').style.width]).toEqual(['scale(0.5)', '170px']);
    unmount();
    column = 500;
    unmount = await mount('desktopFrame', container);
    expect([find('.lw-desktop-frame__screen').style.transform, find('.lw-desktop-frame__stage').style.height]).toEqual(['scale(0.5)', '300px']);
  });
});
