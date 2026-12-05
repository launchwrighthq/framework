// Keyboard behaviour of Dialog, Tabs and Menu in jsdom, for the Solid and the React kit.
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { render as solidRender } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasOpenOverlay, isScrollLocked, openOverlayCount, qrShape } from '../../src/react/index.mts';
import { CASE_DATA, log } from '../support/cases.mts';
import { cases as reactCases } from '../support/react/kit.tsx';
import { cases as solidCases } from '../support/solid/kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Mount = (name: string, container: HTMLElement) => Promise<() => void>;

const kits: Array<[string, Mount]> = [
  [
    'solid',
    async (name, container) => {
      const build = solidCases[name];
      if (build === undefined) throw new Error(`no solid case ${name}`);
      return solidRender(build, container);
    },
  ],
  [
    'react',
    async (name, container) => {
      const build = reactCases[name];
      if (build === undefined) throw new Error(`no react case ${name}`);
      const root = createRoot(container);
      await act(async () => root.render(createElement(Fragment, null, build())));
      return () => act(() => root.unmount());
    },
  ],
];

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
});

async function press(key: string, init: KeyboardEventInit = {}): Promise<void> {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });
}

async function click(el: Element): Promise<void> {
  await act(async () => (el as HTMLElement).click());
}

function $(selector: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
}

function byId(id: string | null): HTMLElement {
  const el = id === null ? null : document.getElementById(id);
  if (el === null) throw new Error(`no element with id ${id}`);
  return el;
}

/** The text of the focused element. */
const focused = (): string => document.activeElement?.textContent ?? 'none';

/** Sets the value of a field as typing does, then fires `input`, which React and Solid both read. */
async function type(field: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The text of the option that `aria-activedescendant` of the combobox names. */
function activeOption(box: HTMLElement): string | null {
  const id = box.getAttribute('aria-activedescendant');
  return id === null ? null : (document.getElementById(id)?.textContent ?? null);
}

describe.each(kits)('%s kit keyboard', (_kit, mount) => {
  it('Dialog: focus moves in, Tab wraps at both ends, Escape closes and restores the focus', async () => {
    unmount = await mount('dialogHarness', container);
    const opener = $('#opener');
    opener.focus();
    await click(opener);
    expect($('[role="dialog"]')).toBeTruthy();
    expect(focused()).toBe('One');

    $('#last').focus();
    await press('Tab');
    expect(focused()).toBe('One');
    await press('Tab', { shiftKey: true });
    expect(focused()).toBe('Two');

    await press('Escape');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(focused()).toBe('Open');
  });

  it('Tabs: arrows skip the disabled tab and wrap, Home and End jump, focus follows selection', async () => {
    unmount = await mount('tabs', container);
    const tabs = () => Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]'));
    const selected = () => tabs().find((t) => t.getAttribute('aria-selected') === 'true')?.textContent;
    tabs()[0]?.focus();

    await press('ArrowRight');
    expect(selected()).toBe('Team');
    expect(focused()).toBe('Team');
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
    expect(container.querySelector('[role="tabpanel"]:not([hidden])')?.textContent).toBe('Team panel');

    await press('ArrowRight');
    expect(selected()).toBe('General');
    await press('ArrowLeft');
    expect(selected()).toBe('Team');
    await press('Home');
    expect(selected()).toBe('General');
    expect(focused()).toBe('General');
    await press('End');
    expect(selected()).toBe('Team');
    await press('a');
    expect(selected()).toBe('Team');
  });

  it('Menu: ArrowDown opens on the first item, arrows skip disabled items, Enter chooses', async () => {
    unmount = await mount('menu', container);
    const trigger = $('.lw-menu__trigger');
    trigger.focus();

    await press('ArrowDown');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect($('[role="menu"]').hidden).toBe(false);
    expect(focused()).toBe('Copy');

    await press('ArrowDown');
    expect(focused()).toBe('Delete');
    await press('ArrowDown');
    expect(focused()).toBe('Copy');
    await press('End');
    expect(focused()).toBe('Delete');
    await press('Home');
    expect(focused()).toBe('Copy');

    await press('Enter');
    expect(log).toEqual(['copy']);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect($('[role="menu"]').hidden).toBe(true);
    expect(focused()).toBe('Actions');
  });

  it('Menu: ArrowUp opens on the last item, Escape closes and returns the focus', async () => {
    unmount = await mount('menu', container);
    const trigger = $('.lw-menu__trigger');
    trigger.focus();

    await press('ArrowUp');
    expect(focused()).toBe('Delete');
    await press('ArrowUp');
    expect(focused()).toBe('Copy');

    await press('Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(focused()).toBe('Actions');
    expect(log).toEqual([]);
  });

  it('Sheet: records the overlay, locks the scroll, and Escape closes it and restores the focus', async () => {
    unmount = await mount('sheetHarness', container);
    const opener = $('#opener');
    opener.focus();
    await click(opener);
    expect($('[role="dialog"]').getAttribute('aria-modal')).toBe('true');
    expect(hasOpenOverlay()).toBe(true);
    expect(isScrollLocked()).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');

    await press('Escape');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(hasOpenOverlay()).toBe(false);
    expect(isScrollLocked()).toBe(false);
    expect(focused()).toBe('Open');
  });

  it('Sheet: Escape closes a dialog over the sheet and leaves the sheet open', async () => {
    unmount = await mount('sheetHarness', container);
    await click($('#opener'));
    const nested = $('#nested');
    nested.focus();
    await click(nested);
    expect(openOverlayCount()).toBe(2);
    expect(focused()).toBe('Inner');

    await press('Escape');
    expect(openOverlayCount()).toBe(1);
    expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(focused()).toBe('Nested');
  });

  it('Sheet: an exclusive sheet closes the open sheet and keeps the focus', async () => {
    unmount = await mount('sheetHarness', container);
    await click($('#opener'));
    await click($('#swap'));
    const titles = Array.from(container.querySelectorAll('[role="dialog"] h2')).map((h) => h.textContent);
    expect(titles).toEqual(['Other']);
    expect(openOverlayCount()).toBe(1);
    expect(focused()).toBe('×');
  });

  it('Popover: opens on click, counts as an overlay, and Escape returns the focus', async () => {
    unmount = await mount('popover', container);
    const trigger = $('.lw-popover__trigger');
    trigger.focus();
    await click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect($('#inside')).toBeTruthy();
    expect(hasOpenOverlay()).toBe(true);
    $('#inside').focus();
    await press('Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(hasOpenOverlay()).toBe(false);
    expect(focused()).toBe('Filters');
  });

  it('Popover: a pointer press outside closes it', async () => {
    unmount = await mount('popover', container);
    await click($('.lw-popover__trigger'));
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect($('.lw-popover__trigger').getAttribute('aria-expanded')).toBe('false');
  });

  it('SearchableSelect: typing filters, arrows skip a disabled option, Enter chooses', async () => {
    unmount = await mount('searchHarness', container);
    const box = $('[role="combobox"]') as HTMLInputElement;
    box.focus();
    await type(box, 'b');
    expect(box.getAttribute('aria-expanded')).toBe('true');
    const options = () => Array.from(container.querySelectorAll('[role="option"]')).map((o) => o.textContent);
    expect(options()).toEqual(['Berlin', 'Barcelona', 'Budapest']);
    expect(activeOption(box)).toBe('Berlin');
    await press('ArrowDown');
    expect(activeOption(box)).toBe('Budapest');
    await press('Enter');
    expect($('#chosen').textContent).toBe('bud');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect(box.value).toBe('Budapest');
  });

  it('SearchableSelect: Escape closes the list and keeps the chosen value', async () => {
    unmount = await mount('searchHarness', container);
    const box = $('[role="combobox"]') as HTMLInputElement;
    box.focus();
    await type(box, 'qq');
    expect($('.lw-combobox__empty').textContent).toBe('No city');
    await press('Escape');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect(box.value).toBe('Zürich');
    expect($('#chosen').textContent).toBe('zrh');
  });

  it('ReasonDialog: the confirm button waits for a reason and sends it trimmed', async () => {
    unmount = await mount('reasonHarness', container);
    const confirm = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Block') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await type($('textarea') as HTMLTextAreaElement, '  spam account  ');
    expect(confirm.disabled).toBe(false);
    await click(confirm);
    expect(log).toEqual(['spam account']);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('CopyButton: copies, and its click does not reach the parent row', async () => {
    unmount = await mount('copyInRow', container);
    await click($('button'));
    expect(log).toEqual(['copy lw_key']);
    await click($('#row'));
    expect(log).toEqual(['copy lw_key', 'row']);
  });

  it('ConfirmDialog: an alertdialog that starts on Cancel and calls onConfirm on Confirm', async () => {
    unmount = await mount('confirmHarness', container);
    const dialog = $('[role="alertdialog"]');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(byId(dialog.getAttribute('aria-labelledby')).textContent).toBe('Delete key');
    expect(focused()).toBe('Cancel');
    const confirm = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Delete') as HTMLButtonElement;
    expect(confirm.className).toContain('lw-button--danger');
    await click(confirm);
    expect(log).toEqual(['confirm']);
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('ConfirmDialog: Escape cancels and calls onConfirm never', async () => {
    unmount = await mount('confirmHarness', container);
    await press('Escape');
    expect(log).toEqual(['cancel']);
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('AlertDialog: an alertdialog with one button that closes it', async () => {
    unmount = await mount('alertHarness', container);
    const dialog = $('[role="alertdialog"]');
    expect(dialog.textContent).toContain('Store it now');
    expect(Array.from(dialog.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['OK']);
    expect(focused()).toBe('OK');
    await click(dialog.querySelector('button') as HTMLButtonElement);
    expect(log).toEqual(['ok']);
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('QrCode: one labelled SVG image whose path is the encoder output', async () => {
    unmount = await mount('qr', container);
    const svg = $('svg');
    const shape = qrShape(CASE_DATA.qr);
    expect([svg.getAttribute('role'), svg.getAttribute('aria-label'), svg.getAttribute('viewBox'), svg.getAttribute('width')]).toEqual(['img', 'Scan to sign in', shape.viewBox, '160']);
    expect(svg.getAttribute('class')).toBe('lw-qr');
    expect(svg.querySelector('path')?.getAttribute('d')).toBe(shape.path);
  });

  it('Menu: a click on the trigger opens it, a click outside closes it', async () => {
    unmount = await mount('menu', container);
    const trigger = $('.lw-menu__trigger');
    await click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});
