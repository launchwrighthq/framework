// Keyboard behaviour of Dialog, Tabs and Menu in jsdom, and the placement of the floating panels
// and the tab overflow, for the Solid and the React kit.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasOpenOverlay, isScrollLocked, openOverlayCount } from '../../src/react/index.mts';
import { PLACEMENT_GAP } from '../../src/services/placement.mts';
import { qrShape } from '../../src/services/qr.mts';
import { REVEAL_SPACE, scrollStep } from '../../src/services/tab-scroll.mts';
import { CASE_DATA, closeGuard, log } from '../support/cases.mts';
import { kits, press, type } from '../support/kits.mts';
import { placed, setRect, setViewport } from '../support/layout.mts';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  log.length = 0;
  closeGuard.answer = () => true;
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
});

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

    $('.lw-dialog__close').focus();
    await press('Tab');
    expect(focused()).toBe('One');
    await press('Tab', { shiftKey: true });
    expect(document.activeElement === $('.lw-dialog__close')).toBe(true);

    await press('Escape');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(focused()).toBe('Open');
  });

  it('Toaster: the region is clear of the dialog actions while a dialog is open, and returns to its placement', async () => {
    unmount = await mount('toastOverDialog', container);
    const region = (): string[] => [...$('section.lw-toast__region').classList];
    expect(region()).toEqual(['lw-toast__region', 'lw-toast__region--bottom']);
    await click($('#opener'));
    expect(region()).toEqual(['lw-toast__region', 'lw-toast__region--bottom', 'lw-toast__region--clear']);
    await press('Escape');
    expect(region()).toEqual(['lw-toast__region', 'lw-toast__region--bottom']);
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
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');
  });

  it('Sheet: a close guard that answers false keeps it open on Escape, the close button and the scrim', async () => {
    unmount = await mount('guardHarness', container);
    await click($('#open-sheet'));
    closeGuard.answer = () => false;
    await press('Escape');
    await click($('button[aria-label="Close"]'));
    await click($('.lw-sheet__backdrop'));
    expect(log).toEqual(['asked', 'asked', 'asked']);
    expect(openOverlayCount()).toBe(1);
  });

  it('Sheet: a close guard that answers true lets Escape close it', async () => {
    unmount = await mount('guardHarness', container);
    await click($('#open-sheet'));
    await press('Escape');
    expect(log).toEqual(['asked']);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('Dialog: the overlay close of the content waits for the promise of its guard', async () => {
    unmount = await mount('guardHarness', container);
    await click($('#open-dialog'));
    let answer: (ok: boolean) => void = () => undefined;
    closeGuard.answer = () => new Promise<boolean>((resolve) => (answer = resolve));
    await click($('#cancel'));
    await click($('.lw-dialog__backdrop'));
    expect(log).toEqual(['asked']);
    expect($('[role="dialog"] h2').textContent).toBe('Rename');
    await act(async () => answer(true));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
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

  it('ConfirmDialog: with a phrase, the confirm button waits for the exact text', async () => {
    unmount = await mount('confirmPhraseHarness', container);
    const dialog = $('[role="alertdialog"]');
    const confirm = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Delete') as HTMLButtonElement;
    const field = dialog.querySelector('input') as HTMLInputElement;
    expect([confirm.disabled, document.activeElement === field]).toEqual([true, true]);
    expect(field.labels?.[0]?.textContent).toBe(`Type ${CASE_DATA.phrase} to confirm`);
    await type(field, CASE_DATA.phrase.toUpperCase());
    expect(confirm.disabled).toBe(true);
    await type(field, CASE_DATA.phrase);
    expect(confirm.disabled).toBe(false);
    await click(confirm);
    expect(log).toEqual(['confirm']);
  });

  it('ConfirmDialog: takes its cancel and phrase words from the text of KitProvider', async () => {
    unmount = await mount('confirmTextHarness', container);
    const dialog = $('[role="alertdialog"]');
    const field = dialog.querySelector('input') as HTMLInputElement;
    expect(field.labels?.[0]?.textContent).toBe(CASE_DATA.text.typeToConfirm(CASE_DATA.phrase));
    expect(Array.from(dialog.querySelectorAll('button')).map((b) => b.textContent)).toContain(CASE_DATA.text.cancel);
  });

  it('AlertDialog: takes its button word from the text of KitProvider', async () => {
    unmount = await mount('alertTextHarness', container);
    expect(Array.from($('[role="alertdialog"]').querySelectorAll('button')).map((b) => b.textContent)).toEqual([CASE_DATA.text.ok]);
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

  it('Menu: Escape and a click outside close a menu whose items are all disabled', async () => {
    unmount = await mount('menuAllDisabled', container);
    const trigger = $('.lw-menu__trigger');
    trigger.focus();
    await press('Enter');
    expect([trigger.getAttribute('aria-expanded'), focused()]).toEqual(['true', 'Actions']);
    await press('Escape');
    expect([trigger.getAttribute('aria-expanded'), focused()]).toEqual(['false', 'Actions']);

    // A click opens the menu and leaves the focus outside it, as Safari does.
    await click(trigger);
    trigger.blur();
    await press('Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await click(trigger);
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(log).toEqual([]);
  });
});

/** Gives a scroll box its widths and a writable scroll position. */
function setScroll(el: Element, metrics: { scrollWidth: number; clientWidth: number; scrollLeft: number }): void {
  for (const [key, value] of Object.entries(metrics)) Object.defineProperty(el, key, { configurable: true, writable: true, value });
}

async function fire(target: EventTarget, type: string): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new Event(type));
  });
}

describe.each(kits)('%s kit placement', (_kit, mount) => {
  // The trigger sits near the right and the bottom edges of the viewport.
  const TRIGGER = { left: 950, top: 700, width: 32, height: 32 };
  const PANEL = { left: 0, top: 0, width: 180, height: 120 };

  let resetViewport: () => void;
  beforeEach(() => {
    resetViewport = setViewport(1024, 768);
    // The panel follows the scroll boxes around its trigger.
    container.style.overflow = 'auto';
  });
  afterEach(() => resetViewport());

  it('Menu: the open list is fixed above a trigger near the bottom and aligned to its right edge', async () => {
    unmount = await mount('menu', container);
    const trigger = $('.lw-menu__trigger');
    const list = $('[role="menu"]');
    setRect(trigger, TRIGGER);
    setRect(list, PANEL);

    await click(trigger);
    await placed();
    expect([list.style.top, list.style.left, list.dataset.side, list.dataset.align]).toEqual([
      `${TRIGGER.top - PLACEMENT_GAP - PANEL.height}px`,
      `${TRIGGER.left + TRIGGER.width - PANEL.width}px`,
      'above',
      'end',
    ]);
  });

  it('Menu: the open list follows its trigger when a scroll box moves it', async () => {
    unmount = await mount('menu', container);
    const trigger = $('.lw-menu__trigger');
    const list = $('[role="menu"]');
    setRect(trigger, TRIGGER);
    setRect(list, PANEL);
    await click(trigger);
    await placed();

    setRect(trigger, { ...TRIGGER, left: 100, top: 100 });
    await fire(container, 'scroll');
    await placed();
    expect([list.style.top, list.style.left, list.dataset.side, list.dataset.align]).toEqual([`${100 + TRIGGER.height + PLACEMENT_GAP}px`, '100px', 'below', 'start']);
  });

  it('Popover: the open panel is fixed at its trigger', async () => {
    unmount = await mount('popover', container);
    const trigger = $('.lw-popover__trigger');
    const panel = byId(trigger.getAttribute('aria-controls'));
    setRect(trigger, { ...TRIGGER, left: 100 });
    setRect(panel, PANEL);

    await click(trigger);
    await placed();
    expect([panel.style.top, panel.style.left, panel.dataset.side]).toEqual([`${TRIGGER.top - PLACEMENT_GAP - PANEL.height}px`, '100px', 'above']);
  });

  it('Menu: the open list is a manual popover in the top layer where the popover API exists', async () => {
    unmount = await mount('menu', container);
    const trigger = $('.lw-menu__trigger');
    const list = $('[role="menu"]');
    const calls: string[] = [];
    list.showPopover = () => calls.push(`show ${list.getAttribute('popover')}`);
    list.hidePopover = () => calls.push('hide');

    await click(trigger);
    await placed();
    await click(trigger);
    await placed();
    expect([calls, list.hasAttribute('popover')]).toEqual([['show manual', 'hide'], false]);
  });

  it('Tabs: marks the side with hidden tabs and scrolls a step from its button', async () => {
    unmount = await mount('tabs', container);
    const list = $('[role="tablist"]');
    const root = list.parentElement as HTMLElement;
    expect(root.hasAttribute('data-overflow')).toBe(false);

    setScroll(list, { scrollWidth: 600, clientWidth: 300, scrollLeft: 0 });
    await fire(list, 'scroll');
    expect(root.dataset.overflow).toBe('end');
    const moves: unknown[] = [];
    list.scrollBy = ((options: ScrollToOptions) => moves.push(options)) as unknown as typeof list.scrollBy;
    await click($('.lw-tabs__scroll[data-side="end"]'));
    await placed();
    expect(moves).toEqual([{ left: scrollStep('end', 300, 'ltr') }]);

    list.scrollLeft = 150;
    await fire(list, 'scroll');
    expect(root.dataset.overflow).toBe('both');
    list.scrollLeft = 300;
    await fire(list, 'scroll');
    expect(root.dataset.overflow).toBe('start');
  });

  it('Tabs: the scroll buttons stay out of the tab order and the accessibility tree', async () => {
    unmount = await mount('tabs', container);
    const buttons = Array.from(container.querySelectorAll<HTMLElement>('.lw-tabs__scroll'));
    expect(buttons.map((b) => [b.dataset.side, b.getAttribute('aria-hidden'), b.tabIndex])).toEqual([
      ['start', 'true', -1],
      ['end', 'true', -1],
    ]);
  });

  it('Tabs: selecting a tab that the list cuts scrolls the list to show it', async () => {
    unmount = await mount('tabs', container);
    const list = $('[role="tablist"]');
    const team = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]')).find((t) => t.textContent === 'Team') as HTMLElement;
    setScroll(list, { scrollWidth: 600, clientWidth: 300, scrollLeft: 0 });
    setRect(list, { left: 0, top: 0, width: 300, height: 36 });
    setRect(team, { left: 260, top: 0, width: 80, height: 36 });

    await click(team);
    await placed();
    expect(list.scrollLeft).toBe(340 - 300 + REVEAL_SPACE);
  });
});
