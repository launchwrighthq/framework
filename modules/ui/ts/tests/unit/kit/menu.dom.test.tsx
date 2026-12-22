import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { log } from '../../support/cases.mts';
import { kitsOf, press } from '../../support/kits.mts';
import { REASON } from '../../support/menu-cases.mts';
import { cases as reactCases } from '../../support/react/menu.tsx';
import { cases as solidCases } from '../../support/solid/menu.tsx';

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

/** The label of the focused row, else the text of the focused element. */
const focused = (): string => {
  const el = document.activeElement;
  return (el?.querySelector('[data-label]') ?? el)?.textContent ?? 'none';
};

function row(label: string): HTMLElement {
  const el = Array.from(container.querySelectorAll<HTMLElement>('[data-path]')).find((r) => r.querySelector('[data-label]')?.textContent === label);
  if (el === undefined) throw new Error(`no row ${label} in ${container.innerHTML}`);
  return el;
}

/** The count of open menus: the first level and each sub-menu. */
const levels = (): number => container.querySelectorAll('[role="menu"]:not([hidden])').length;

const trigger = (): HTMLElement => container.querySelector('.lw-menu__trigger') as HTMLElement;

async function click(el: HTMLElement): Promise<void> {
  await act(async () => el.click());
}

/** Moves the pointer over a row. */
async function hover(label: string, pointerType = 'mouse'): Promise<void> {
  await act(async () => {
    const event = new MouseEvent('pointermove', { bubbles: true });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    row(label).dispatchEvent(event);
  });
}

describe.each(kitsOf(solidCases, reactCases))('Menu rows (%s kit)', (_kit, mount) => {
  beforeEach(async () => {
    unmount = await mount('full', container);
    trigger().focus();
    await press('ArrowDown');
  });

  it('opens the sub-menu of a row that a screen reader focused', async () => {
    const opener = container.querySelector('[aria-haspopup="menu"][data-path]') as HTMLElement;
    await act(async () => opener.focus());
    await press('ArrowRight');
    expect([levels(), opener.getAttribute('aria-expanded')]).toEqual([2, 'true']);
  });

  it('gives each kind of row its role, state and parts', () => {
    const roles = Array.from(container.querySelectorAll('[data-path]')).map((el) => [el.getAttribute('role'), el.getAttribute('aria-checked'), el.getAttribute('aria-disabled')]);
    expect(roles).toEqual([
      ['menuitem', null, null],
      ['menuitem', null, null],
      ['menuitemcheckbox', 'false', null],
      ['menuitem', null, 'true'],
      ['menuitem', null, null],
    ]);
    expect(container.querySelectorAll('[role="separator"]')).toHaveLength(1);
    const group = container.querySelector('[role="group"]');
    expect(document.getElementById(group?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Invoice');
    expect(group?.querySelectorAll('[data-path]')).toHaveLength(2);
    expect([row('Assign to').getAttribute('aria-haspopup'), row('Assign to').getAttribute('aria-expanded')]).toEqual(['menu', 'false']);
    expect(row('Edit').querySelector('.lw-menu__icon')?.textContent).toBe('i');
    expect(row('Edit').getAttribute('aria-keyshortcuts')).toBe('E');
    expect(row('Delete').className).toContain('lw-menu__item--danger');
  });

  it('moves over labels, separators and unavailable rows, and to the first and last row', async () => {
    const seen = [focused()];
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'End']) {
      await press(key);
      seen.push(focused());
    }
    expect(seen).toEqual(['Edit', 'Assign to', 'Reminders', 'Refund', 'Delete', 'Edit', 'Delete', 'Edit', 'Delete']);
  });

  it('moves to the row that starts with the typed letters', async () => {
    await press('r');
    expect(focused()).toBe('Reminders');
    await press('r');
    expect(focused()).toBe('Refund');
    await press('Home');
    await press('d', { ctrlKey: true });
    expect(focused()).toBe('Edit');
  });

  it('opens the sub-menu with ArrowRight, and ArrowLeft and Escape close one level', async () => {
    await press('ArrowDown');
    await press('ArrowRight');
    expect([focused(), levels(), row('Assign to').getAttribute('aria-expanded')]).toEqual(['Dana', 2, 'true']);
    await press('ArrowDown');
    expect(focused()).toBe('Ilya');
    await press('ArrowLeft');
    expect([focused(), levels()]).toEqual(['Assign to', 1]);
    await press('Enter');
    expect([focused(), levels()]).toEqual(['Dana', 2]);
    await press('Escape');
    expect([focused(), levels()]).toEqual(['Assign to', 1]);
    await press('Escape');
    expect([focused(), levels()]).toEqual(['Actions', 0]);
  });

  it('chooses a radio row in the sub-menu and closes the menu', async () => {
    await press('ArrowDown');
    await press('ArrowRight');
    expect(row('Dana').getAttribute('aria-checked')).toBe('true');
    await press('ArrowDown');
    await press('Enter');
    expect([log, levels(), focused()]).toEqual([['ilya'], 0, 'Actions']);
    await press('ArrowDown');
    await press('ArrowDown');
    await press('ArrowRight');
    expect([row('Dana').getAttribute('aria-checked'), row('Ilya').getAttribute('aria-checked')]).toEqual(['false', 'true']);
  });

  it('keeps the menu open and the focus on a check row after Space, and closes it after Enter', async () => {
    await press('ArrowDown');
    await press('ArrowDown');
    const before = row('Reminders');
    await press(' ');
    expect([log, levels(), focused(), row('Reminders').getAttribute('aria-checked')]).toEqual([['reminders true'], 1, 'Reminders', 'true']);
    expect(row('Reminders')).toBe(before);
    await click(row('Reminders'));
    expect([log.at(-1), levels()]).toEqual(['reminders false', 1]);
    await press('Enter');
    expect([log.at(-1), levels()]).toEqual(['reminders true', 0]);
  });

  it('gives the reason of an unavailable row in a tooltip and does nothing', async () => {
    const tip = row('Refund').parentElement?.querySelector<HTMLElement>('[role="tooltip"]');
    expect([tip?.textContent, tip?.hidden, row('Refund').getAttribute('aria-describedby')]).toEqual([REASON, true, tip?.id]);
    await press('End');
    await press('ArrowUp');
    expect([focused(), tip?.hidden]).toEqual(['Refund', false]);
    await press('Enter');
    await click(row('Refund'));
    expect([log, levels(), focused()]).toEqual([[], 1, 'Refund']);
  });

  it('opens a sub-menu under a resting pointer and keeps the focus on its row', async () => {
    await hover('Assign to');
    expect([focused(), levels()]).toEqual(['Assign to', 1]);
    await vi.waitFor(() => expect([focused(), levels()]).toEqual(['Assign to', 2]));

    // The pointer crosses another row on its way into the sub-menu.
    await hover('Reminders');
    await hover('Ilya');
    expect([focused(), levels()]).toEqual(['Ilya', 2]);
    await hover('Reminders');
    await vi.waitFor(() => expect([focused(), levels()]).toEqual(['Reminders', 1]));
  });

  it('opens a sub-menu on a tap and not on a touch move', async () => {
    await hover('Assign to', 'touch');
    expect([focused(), levels()]).toEqual(['Edit', 1]);
    await click(row('Assign to'));
    expect(levels()).toBe(2);
    await click(row('Ilya'));
    expect([log, levels()]).toEqual([['ilya'], 0]);
  });
});

describe.each(kitsOf(solidCases, reactCases))('Menu in a dialog (%s kit)', (_kit, mount) => {
  it('closes with Escape and leaves the dialog open', async () => {
    unmount = await mount('inDialog', container);
    trigger().focus();
    await press('Enter');
    expect(levels()).toBe(1);
    await press('Escape');
    expect([levels(), log]).toEqual([0, []]);
    await press('Escape');
    expect(log).toEqual(['dialog closed']);
  });
});
