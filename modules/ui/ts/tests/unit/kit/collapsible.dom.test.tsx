// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/collapsible.tsx';
import { cases as solidCases } from '../../support/solid/collapsible.tsx';

describe.each(kitsOf(solidCases, reactCases))('Collapsible (%s kit)', (_kit, mount) => {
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

  const click = (): Promise<void> => act(async () => $('button').click());

  it('opens and folds its panel with the header button', async () => {
    unmount = await mount('folded', container);
    const state = (): unknown[] => [$('button').getAttribute('aria-expanded'), $('.lw-collapsible__panel').hidden];
    expect(state()).toEqual(['false', true]);
    await click();
    expect(state()).toEqual(['true', false]);
    await click();
    expect(state()).toEqual(['false', true]);
  });

  it('keeps the state that its parent owns', async () => {
    unmount = await mount('owned', container);
    await click();
    expect($('button').getAttribute('aria-expanded')).toBe('false');
  });
});
