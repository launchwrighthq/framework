// The focus, the scrim, the exit motion and the promise of the modal overlays, in both kits.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { log } from '../../support/cases.mts';
import { kitsOf, press } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/modal.tsx';
import { cases as solidCases } from '../../support/solid/modal.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  log.length = 0;
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
});

const $ = (selector: string): HTMLElement => {
  const el = container.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`no element ${selector}`);
  return el;
};

const count = (selector: string): number => container.querySelectorAll(selector).length;

const focusIsOn = (selector: string): boolean => document.activeElement === $(selector);

async function click(selector: string): Promise<void> {
  await act(async () => $(selector).click());
}

async function pointerDown(selector: string): Promise<void> {
  await act(async () => void $(selector).dispatchEvent(new Event('pointerdown', { bubbles: true })));
}

const openDialog = async (): Promise<void> => {
  $('#opener').focus();
  await click('#opener');
};

/** Gives every element one animation that ends when the returned call runs. */
function fakeAnimations(): () => Promise<void> {
  let end = (): void => undefined;
  const finished = new Promise<void>((resolve) => {
    end = resolve;
  });
  HTMLElement.prototype.getAnimations = () => [{ finished } as unknown as Animation];
  return async () => {
    end();
    // The removal waits for allSettled, which takes a few microtasks.
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  };
}

describe.each(kitsOf(solidCases, reactCases))('%s kit modal', (_kit, mount) => {
  it('Dialog: moves the focus to the first field, past a link and the close button', async () => {
    unmount = await mount('project', container);
    await openDialog();
    expect(focusIsOn('.lw-dialog input')).toBe(true);
  });

  it('Dialog: the close button closes it and gives the focus back', async () => {
    unmount = await mount('project', container);
    await openDialog();
    await click('.lw-dialog__close');
    expect(count('.lw-dialog')).toBe(0);
    expect(focusIsOn('#opener')).toBe(true);
  });

  it('Dialog: a press that starts in the panel and ends on the scrim keeps it open', async () => {
    unmount = await mount('project', container);
    await openDialog();
    await pointerDown('#note');
    await click('.lw-dialog__backdrop');
    expect(count('.lw-dialog')).toBe(1);
    await pointerDown('.lw-dialog__backdrop');
    await click('.lw-dialog__backdrop');
    expect(count('.lw-dialog')).toBe(0);
  });

  it('Dialog: with the focus lost, Tab takes it back in and Escape closes the dialog', async () => {
    unmount = await mount('project', container);
    await openDialog();
    $('.lw-dialog input').blur();
    await press('Tab');
    expect(focusIsOn('.lw-dialog input')).toBe(true);
    $('.lw-dialog input').blur();
    await press('Escape');
    expect(count('.lw-dialog')).toBe(0);
  });

  it('Dialog: the closed box stays for its exit animation, out of reach, and then goes', async () => {
    const end = fakeAnimations();
    unmount = await mount('project', container);
    await openDialog();
    await press('Escape');
    const box = $('.lw-dialog__backdrop');
    expect([box.dataset['state'], box.getAttribute('aria-hidden'), box.inert]).toEqual(['closed', 'true', true]);
    expect(count('[role="dialog"], .lw-dialog [id]')).toBe(0);
    expect(focusIsOn('#opener')).toBe(true);
    await end();
    expect(count('.lw-dialog__backdrop')).toBe(0);
  });

  it('useConfirm: shows the text and the rows, starts on Cancel, and answers true on confirm', async () => {
    unmount = await mount('ask', container);
    await click('#ask');
    const dialog = $('[role="alertdialog"]');
    expect(document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent).toBe('You cannot undo this.');
    expect(count('.lw-confirm__row')).toBe(5);
    expect(document.activeElement?.textContent).toBe('Cancel');
    const yes = $('.lw-button--danger');
    expect(yes.textContent).toBe('Yes');
    await click('.lw-button--danger');
    expect(log).toEqual(['answer true']);
    expect(count('[role="alertdialog"]')).toBe(0);
  });

  it('useConfirm: answers false on Escape, and when the provider unmounts', async () => {
    unmount = await mount('ask', container);
    await click('#ask');
    await press('Escape');
    expect(log).toEqual(['answer false']);
    await click('#ask');
    unmount();
    unmount = undefined;
    await act(async () => Promise.resolve());
    expect(log).toEqual(['answer false', 'answer false']);
  });
});
