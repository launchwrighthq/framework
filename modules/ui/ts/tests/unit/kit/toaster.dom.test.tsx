// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kitsOf } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/toaster.tsx';
import { cases as solidCases } from '../../support/solid/toaster.tsx';
import { resetToasterCase, toasterCase } from '../../support/toaster.mts';

describe.each(kitsOf(solidCases, reactCases))('Toaster (%s kit)', (_kit, mount) => {
  let container: HTMLElement;
  let unmount = (): void => undefined;
  const $ = <E extends HTMLElement>(selector: string): E => {
    const el = document.querySelector<E>(selector);
    if (el === null) throw new Error(`no element ${selector}`);
    return el;
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    resetToasterCase();
    container = document.body.appendChild(document.createElement('div'));
  });

  afterEach(() => {
    unmount();
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const change = <R,>(run: () => R): Promise<R> => act(async () => run());
  const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const messages = (): Array<string | null> => Array.from(document.querySelectorAll('.lw-toast__message')).map((el) => el.textContent);
  const pointer = (type: string): Promise<boolean> => change(() => $('.lw-toast__region').dispatchEvent(new MouseEvent(type)));

  it('shows the detail and the action, and the action dismisses the toast', async () => {
    unmount = await mount('toaster', container);
    const undo = vi.fn();
    await change(() => toasterCase.store.push({ message: 'Widget removed', detail: 'Orders', action: { label: 'Undo', onClick: undo } }));
    expect($('.lw-toast__detail').textContent).toBe('Orders');
    await change(() => $('.lw-toast__action').click());
    expect(undo).toHaveBeenCalledOnce();
    expect(messages()).toEqual([]);
  });

  it('keeps a persistent toast after its action', async () => {
    unmount = await mount('toaster', container);
    const reload = vi.fn();
    await change(() => toasterCase.store.push({ message: 'New version', persistent: true, action: { label: 'Reload', onClick: reload } }));
    await change(() => $('.lw-toast__action').click());
    expect(reload).toHaveBeenCalledOnce();
    expect(messages()).toEqual(['New version']);
  });

  it('waits under the pointer and then runs the rest of the time', async () => {
    unmount = await mount('toaster', container);
    await change(() => toasterCase.store.push({ message: 'Saved' }));
    await pass(4000);
    await pointer('pointerenter');
    await pass(20_000);
    expect(messages()).toEqual(['Saved']);
    await pointer('pointerleave');
    await pass(900);
    expect(messages()).toEqual(['Saved']);
    await pass(200);
    expect(messages()).toEqual([]);
  });

  it('waits while a button of a toast has the focus', async () => {
    unmount = await mount('toaster', container);
    await change(() => toasterCase.store.push({ message: 'Saved' }));
    await change(() => $('.lw-toast__close').focus());
    await pass(20_000);
    expect(messages()).toEqual(['Saved']);
    await change(() => $('.lw-toast__close').blur());
    await pass(5000);
    expect(messages()).toEqual([]);
  });

  it('hands the focus of a dismissed toast to the next one, then back to where it came from', async () => {
    unmount = await mount('overDialog', container);
    await change(() => ['a', 'b'].map((message) => toasterCase.store.push({ message })));
    await change(() => $('#name').focus());
    await change(() => $('.lw-toast__close').focus());
    await change(() => (document.activeElement as HTMLElement).click());
    expect(document.activeElement?.closest('.lw-toast')?.textContent).toBe('b');
    await change(() => (document.activeElement as HTMLElement).click());
    expect(document.activeElement?.id).toBe('name');
  });

  it.each(['overDialog', 'overPopover'])('a press on a toast closes nothing under it: %s', async (name) => {
    unmount = await mount(name, container);
    await change(() => toasterCase.store.push({ message: 'Saved' }));
    await change(() => {
      const message = $('.lw-toast__message');
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) message.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    });
    expect(toasterCase.closed).toEqual([]);
  });

  it('moves one toast of a promise from the spinner to the result in the same element', async () => {
    unmount = await mount('toaster', container);
    let resolve = (_rows: number): void => undefined;
    const work = new Promise<number>((done) => (resolve = done));
    await change(() => void toasterCase.store.promise(work, { loading: 'Exporting', success: (rows) => `${rows} rows ready`, error: 'Export failed' }));
    const toast = $('.lw-toast');
    expect(toast.querySelectorAll('.lw-spinner')).toHaveLength(1);
    expect(toast.querySelectorAll('.lw-toast__close')).toHaveLength(0);
    await change(() => resolve(240));
    expect($('.lw-toast')).toBe(toast);
    expect(messages()).toEqual(['240 rows ready']);
    expect(toast.classList.contains('lw-toast--success')).toBe(true);
    expect(toast.querySelectorAll('.lw-toast__close')).toHaveLength(1);
  });

  it('keeps a leaving toast for 150 ms, and drops it at once under reduced motion', async () => {
    let reduced = false;
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
    unmount = await mount('toaster', container);
    const first = await change(() => toasterCase.store.push({ message: 'a' }));
    await change(() => toasterCase.store.dismiss(first));
    expect($('.lw-toast').classList.contains('lw-toast--leaving')).toBe(true);
    await pass(150);
    expect(messages()).toEqual([]);
    reduced = true;
    const second = await change(() => toasterCase.store.push({ message: 'b' }));
    await change(() => toasterCase.store.dismiss(second));
    expect(messages()).toEqual([]);
  });
});
