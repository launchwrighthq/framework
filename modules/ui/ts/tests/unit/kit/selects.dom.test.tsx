import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kitsOf, press, type } from '../../support/kits.mts';
import { cases as reactCases } from '../../support/react/selects.tsx';
import { calls } from '../../support/select-data.mts';
import { cases as solidCases } from '../../support/solid/selects.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  calls.length = 0;
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
  vi.useRealTimers();
});

function $<E extends HTMLElement = HTMLElement>(selector: string): E {
  const el = container.querySelector<E>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
}

const click = (el: HTMLElement): Promise<void> => act(async () => el.click());
const value = (): string | null => $('output').textContent;

/** The label of the option that the focused element names as active, or null. */
function active(): string | null {
  const id = document.activeElement?.getAttribute('aria-activedescendant');
  return id ? (document.getElementById(id)?.querySelector('.lw-option-list__label')?.textContent ?? null) : null;
}

const labels = (): Array<string | null> => Array.from(container.querySelectorAll('[role="option"] .lw-option-list__label')).map((el) => el.textContent);

describe.each(kitsOf(solidCases, reactCases))('the selects (%s kit)', (_kit, mount) => {
  it('Select: the keys open, move, choose and close as in a native select', async () => {
    unmount = await mount('select', container);
    const select = $<HTMLSelectElement>('select');
    select.focus();
    await press('ArrowDown');
    expect([select.getAttribute('aria-expanded'), active()]).toEqual(['true', 'Any role']);
    const seen: Array<string | null> = [];
    for (const key of ['ArrowDown', 'ArrowDown', 'End', 'ArrowDown', 'Home', 'e']) {
      await press(key);
      seen.push(active());
    }
    expect(seen).toEqual(['Owner', 'Editor', 'Viewer', 'Viewer', 'Any role', 'Editor']);
    await press('Enter');
    expect([value(), select.value, container.querySelector('[role="listbox"]'), document.activeElement === select]).toEqual(['editor', 'editor', null, true]);
    await press('End');
    await press('Escape');
    expect([value(), select.getAttribute('aria-expanded')]).toEqual(['editor', 'false']);
    await press('v');
    expect([value(), select.getAttribute('aria-expanded')]).toEqual(['viewer', 'false']);
  });

  it('Select: a press opens the own list, a click chooses, and the form reads the value', async () => {
    unmount = await mount('select', container);
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    await act(async () => void $('select').dispatchEvent(press));
    expect(press.defaultPrevented).toBe(true);
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'));
    await click(rows[2] as HTMLElement);
    expect(container.querySelector('[role="listbox"]')).not.toBeNull();
    await click(rows[1] as HTMLElement);
    expect([value(), new FormData($<HTMLFormElement>('form')).get('role')]).toEqual(['owner', 'owner']);
  });

  it('Select: options that load after the value show the value', async () => {
    unmount = await mount('late', container);
    await click($('button'));
    expect($<HTMLSelectElement>('select').value).toBe('editor');
  });

  it('SearchableSelect: with multiple the keys add chips, and Backspace removes the last one', async () => {
    unmount = await mount('many', container);
    $('#roles').focus();
    await press('ArrowDown');
    expect((document.activeElement as HTMLElement).className).toBe('lw-combobox__search-field');
    await press('Enter');
    await press('ArrowDown');
    await press('Enter');
    expect([value(), $('.lw-combobox__foot').textContent]).toEqual(['owner,editor', '2 selectedClear']);
    await press('Backspace');
    expect(value()).toBe('owner');
    await press('Escape');
    expect([$('#roles').getAttribute('aria-expanded'), document.activeElement === $('#roles')]).toEqual(['false', true]);
    await click($('[aria-label="Remove Owner"]'));
    expect([value(), document.activeElement === $('#roles')]).toEqual(['', true]);
  });

  it('SearchableSelect: search answers the typed text and keeps the label of a choice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    unmount = await mount('search', container);
    $('#roles').focus();
    await press('ArrowDown');
    expect(container.querySelector('.lw-combobox__spinner')).not.toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(labels()).toEqual(['Ada', 'Bob']);
    await type(document.activeElement as HTMLInputElement, 'b');
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(calls).toEqual(['search:', 'search:b']);
    await press('ArrowDown');
    await press('Enter');
    await press('Escape');
    expect([value(), $('.lw-combobox__chip-label').textContent]).toEqual(['bob', 'Bob']);
  });

  it('SearchableSelect: the end of the list reads the next page once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    unmount = await mount('search', container);
    $('#roles').focus();
    await press('ArrowDown');
    await act(async () => vi.advanceTimersByTimeAsync(0));
    const list = $('[role="listbox"]');
    Object.defineProperties(list, { clientHeight: { value: 100 }, scrollHeight: { value: 100, configurable: true } });
    await act(async () => void list.dispatchEvent(new Event('scroll')));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(labels()).toEqual(['Ada', 'Bob', 'Cy']);
    await act(async () => void list.dispatchEvent(new Event('scroll')));
    expect(calls).toEqual(['search:', 'next::2', 'next::3']);
  });

  it('MultiSelect: the keys check options, and the value keeps the order of the options', async () => {
    unmount = await mount('multi', container);
    $('#roles').focus();
    await press(' ');
    expect(active()).toBe('Viewer');
    await type(document.activeElement as HTMLInputElement, 'own');
    expect(labels()).toEqual(['Owner']);
    await press('Enter');
    expect([value(), $('[role="option"]').getAttribute('aria-selected')]).toEqual(['owner,viewer', 'true']);
    await click($('.lw-combobox__foot-clear'));
    expect(value()).toBe('');
  });

  it('ToggleGroup: an unavailable item keeps the focus and gives no change', async () => {
    unmount = await mount('toggle', container);
    const [day, live] = [$('button:first-child'), $('[aria-disabled="true"]')];
    live.focus();
    await click(live);
    await click(day);
    expect([document.activeElement === live, calls]).toEqual([true, ['day']]);
  });
});
