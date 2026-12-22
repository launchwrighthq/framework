// Calendar, DateInput and DateRangeFilter of both kits in jsdom: the grid for a screen reader, the
// keyboard, typed dates, and the draft of the range filter.
import { act, createElement } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changes, dateKits } from '../support/dates.mts';
import { press, type } from '../support/kits.mts';
import { ReactDates } from '../support/react/dates.tsx';

let container: HTMLElement;
let unmount: (() => void) | undefined;
const width = window.innerWidth;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  changes.length = 0;
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
  window.innerWidth = width;
});

function $<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = container.querySelector<T>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
}

const all = (selector: string): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>(selector));
const day = (date: string): HTMLElement => $(`[data-day="${date}"]`);
const click = async (el: HTMLElement): Promise<void> => act(async () => el.click());
/** The button with this text or name. */
function button(name: string): HTMLButtonElement {
  const found = all('button').find((el) => el.textContent === name || el.getAttribute('aria-label') === name);
  if (found === undefined) throw new Error(`no button ${name}`);
  return found as HTMLButtonElement;
}
const focusedDay = (): string | undefined => (document.activeElement as HTMLElement | null)?.dataset['day'];
const titles = (): string[] => all('.lw-calendar__title').map((el) => el.textContent ?? '');
const blur = async (el: HTMLElement): Promise<void> =>
  act(async () => {
    el.focus();
    el.blur();
  });

describe.each(dateKits)('%s Calendar', (_kit, mount) => {
  it('is a grid with named columns, one tab stop, the picked day and today', async () => {
    unmount = await mount('single', container);
    const grid = $('table');
    expect(grid.getAttribute('role')).toBe('grid');
    expect(document.getElementById(grid.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('December 2026');
    expect(all('th').map((el) => [el.textContent, el.getAttribute('aria-label')])[0]).toEqual(['Mo', 'Monday']);
    expect(all('[data-day][tabindex="0"]').map((el) => el.dataset['day'])).toEqual(['2026-12-15']);
    expect(all('[aria-selected="true"]').map((el) => el.getAttribute('aria-label')?.replace(',', ''))).toEqual(['Tuesday 15 December 2026']);
    expect(all('[aria-current="date"]').map((el) => el.dataset['day'])).toEqual(['2026-12-22']);
    expect(all('[aria-disabled="true"][data-day]').map((el) => el.dataset['day'])).toEqual(['2026-12-29', '2026-12-30', '2026-12-31']);
  });

  it('moves the focus with the keyboard over the month edge, and Enter picks', async () => {
    unmount = await mount('single', container);
    day('2026-12-15').focus();
    await press('ArrowDown');
    expect(focusedDay()).toBe('2026-12-22');
    await press('Home');
    expect(focusedDay()).toBe('2026-12-21');
    await press('PageUp');
    expect(focusedDay()).toBe('2026-11-21');
    expect(titles()).toEqual(['November 2026']);
    await press('Enter');
    expect(changes).toEqual(['2026-11-21']);
    expect(day('2026-11-21').getAttribute('aria-selected')).toBe('true');
  });

  it('turns the month with its buttons, stops at the last allowed month, and refuses a day past it', async () => {
    unmount = await mount('single', container);
    expect(button('Next month').getAttribute('aria-disabled')).toBe('true');
    await click(day('2026-12-30'));
    expect(changes).toEqual([]);
    await click(button('Previous month'));
    expect(titles()).toEqual(['November 2026']);
    await click(button('Next month'));
    expect(titles()).toEqual(['December 2026']);
  });

  it('shows two months and picks a range over their edge, last end first', async () => {
    unmount = await mount('range', container);
    expect(titles()).toEqual(['November 2026', 'December 2026']);
    expect(all('table').map((el) => el.getAttribute('aria-multiselectable'))).toEqual(['true', 'true']);
    await click(day('2026-12-10'));
    await click(day('2026-11-28'));
    expect(changes.at(-1)).toEqual({ first: '2026-11-28', last: '2026-12-10' });
    expect(all('[aria-selected="true"]')).toHaveLength(13);
  });

  it('shows one month under 640 px', async () => {
    window.innerWidth = 390;
    unmount = await mount('range', container);
    expect(titles()).toEqual(['December 2026']);
  });
});

describe.each(dateKits)('%s DateInput', (_kit, mount) => {
  const field = (): HTMLInputElement => $<HTMLInputElement>('.lw-date-input__field');

  it('shows the value in the shape of the locale and reads a typed date on blur', async () => {
    unmount = await mount('input', container);
    expect(field().value).toBe('15 Dec 2026');
    expect(field().placeholder).toBe('DD/MM/YYYY');
    await type(field(), '3/1/2027');
    expect(changes).toEqual([]);
    await blur(field());
    expect(changes).toEqual(['2027-01-03']);
    expect(field().value).toBe('3 Jan 2027');
  });

  it('keeps a wrong text with its fault, gives null, and forgets both on a reset', async () => {
    unmount = await mount('input', container);
    await type(field(), '31.02.2026');
    field().focus();
    await press('Enter');
    const message = document.getElementById(field().getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toBe('February 2026 has 28 days.');
    expect([field().value, field().getAttribute('aria-invalid')]).toEqual(['31.02.2026', 'true']);
    expect(changes).toEqual([null]);
    await type(field(), '1.2.2026');
    await press('Enter');
    expect([field().value, field().getAttribute('aria-invalid')]).toEqual(['1 Feb 2026', null]);
    await click($('#outside'));
    expect(field().value).toBe('');
  });

  it('opens the calendar on the picked day with Arrow Down, and a pick closes it with the focus in the field', async () => {
    unmount = await mount('input', container);
    field().focus();
    await press('ArrowDown');
    expect(focusedDay()).toBe('2026-12-15');
    await press('ArrowRight');
    await press('Enter');
    expect(changes).toEqual(['2026-12-16']);
    expect(container.querySelector('table')).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it('closes on Escape with no change and the focus on its button', async () => {
    unmount = await mount('input', container);
    await click(button('Open the calendar, Due'));
    await press('Escape');
    expect(container.querySelector('table')).toBeNull();
    expect(document.activeElement).toBe(button('Open the calendar, Due'));
    expect(changes).toEqual([]);
  });

  it('withTime counts the clock of the zone, steps the time with the arrow keys and stays open on a pick', async () => {
    unmount = await mount('time', container);
    expect(field().value).toBe('15 Dec 2026, 09:30');
    await click(button('Open the calendar, Due'));
    const [hour, minute] = all('[role="spinbutton"]') as [HTMLInputElement, HTMLInputElement];
    hour.focus();
    await press('ArrowUp');
    minute.focus();
    await press('ArrowDown');
    expect(changes).toEqual(['2026-12-15T09:30:00.000Z', '2026-12-15T09:25:00.000Z']);
    await type(minute, '7');
    await blur(minute);
    await click(day('2026-12-16'));
    expect(changes.at(-1)).toBe('2026-12-16T09:07:00.000Z');
    expect($('.lw-date-input__zone').textContent).toBe('Berlin');
    await click(button('Done'));
    expect(field().value).toBe('16 Dec 2026, 10:07');
    expect(document.activeElement).toBe(field());
  });

  it('has no calendar button while it is disabled', async () => {
    unmount = await mount('disabled', container);
    expect(field().disabled).toBe(true);
    expect(container.querySelector('.lw-date-input__open')).toBeNull();
  });
});

describe.each(dateKits)('%s DateRangeFilter', (_kit, mount) => {
  const trigger = (): HTMLElement => $('.lw-date-range-filter__trigger');
  const ends = (): string[] => (all('.lw-date-range-filter__end') as HTMLInputElement[]).map((el) => el.value);
  const pressed = (): string[] => all('.lw-date-range-filter__preset[aria-pressed="true"]').map((el) => el.textContent ?? '');

  it('names the range and the zone on the trigger, and opens on the range', async () => {
    unmount = await mount('filter', container);
    expect(trigger().textContent).toBe('Created: 1 Dec to 14 Dec 2026Berlin');
    await click(trigger());
    expect(ends()).toEqual(['1 Dec 2026', '14 Dec 2026']);
    expect(pressed()).toEqual(['Custom range']);
    expect($('.lw-date-range-filter__count').textContent).toBe('14 days');
    expect($('.lw-date-range-filter__note').textContent).toBe('Days in Europe/Berlin, UTC+1');
    expect(focusedDay()).toBe('2026-12-14');
  });

  it('writes the picked days as instants of the zone, on Apply only', async () => {
    unmount = await mount('filter', container);
    await click(trigger());
    await click(day('2026-12-03'));
    await click(day('2026-12-05'));
    expect(changes).toEqual([]);
    await click(button('Apply'));
    expect(changes).toEqual([{ from: Date.UTC(2026, 11, 2, 23), to: Date.UTC(2026, 11, 5, 23) }]);
    expect(trigger().textContent).toContain('3 Dec to 5 Dec 2026');
    expect(container.querySelector('table')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('fills the calendar from a preset and writes its id', async () => {
    unmount = await mount('filter', container);
    await click(trigger());
    await click(button('Last month'));
    expect(ends()).toEqual(['1 Nov 2026', '30 Nov 2026']);
    expect(pressed()).toEqual(['Last month']);
    await click(button('Apply'));
    expect(changes).toEqual([{ from: Date.UTC(2026, 9, 31, 23), to: Date.UTC(2026, 10, 30, 23), preset: 'last-month' }]);
    expect(trigger().textContent).toContain('Last month');
  });

  it('writes null for a preset with no bound and shows its name', async () => {
    unmount = await mount('filter', container);
    await click(trigger());
    await click(button('All time'));
    await click(button('Apply'));
    expect(changes).toEqual([null]);
    expect(trigger().textContent).toContain('All time');
  });

  it.each(['Cancel', 'Escape'])('%s keeps the old range and drops the draft', async (way) => {
    unmount = await mount('filter', container);
    await click(trigger());
    await click(button('Today'));
    if (way === 'Escape') await press('Escape');
    else await click(button('Cancel'));
    expect(changes).toEqual([]);
    expect(container.querySelector('table')).toBeNull();
    expect(document.activeElement).toBe(trigger());
    await click(trigger());
    expect(ends()).toEqual(['1 Dec 2026', '14 Dec 2026']);
  });

  it('takes typed ends, moves the other end along, and holds Apply on a fault', async () => {
    unmount = await mount('filter', container);
    await click(trigger());
    const [first] = all('.lw-date-range-filter__end') as [HTMLInputElement];
    await type(first, '20/12/2026');
    await blur(first);
    expect(ends()).toEqual(['20 Dec 2026', '20 Dec 2026']);
    await type(first, '31/11/2026');
    await blur(first);
    expect($('.lw-date-range-filter__error').textContent).toBe('November 2026 has 30 days.');
    expect(button('Apply').disabled).toBe(true);
  });

  it('is a bottom sheet with one month and a select of the presets under 640 px', async () => {
    window.innerWidth = 390;
    unmount = await mount('filter', container);
    await click(trigger());
    expect($('[role="dialog"]').dataset['side']).toBe('bottom');
    expect(titles()).toEqual(['December 2026']);
    const select = $<HTMLSelectElement>('select');
    expect(Array.from(select.options, (option) => option.text)).toEqual(['Today', 'Last 7 days', 'Last month', 'All time', 'Custom range']);
    expect(select.selectedOptions[0]?.text).toBe('Custom range');
    await act(async () => {
      select.value = '7d';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(select.selectedOptions[0]?.text).toBe('Last 7 days');
    await click(button('Apply'));
    expect(changes).toEqual([{ from: Date.UTC(2026, 11, 15, 23), to: Date.UTC(2026, 11, 22, 23), preset: '7d' }]);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('react DateRangeFilter hydration', () => {
  it('hydrates the desktop markup on a phone width with no mismatch, then takes the sheet', async () => {
    window.innerWidth = 390;
    const tree = createElement(ReactDates, { name: 'filter' });
    container.innerHTML = renderToString(tree);
    const errors: unknown[] = [];
    let root: Root | undefined;
    await act(async () => {
      root = hydrateRoot(container, tree, { onRecoverableError: (error) => errors.push(error) });
    });
    unmount = () => act(() => root?.unmount());
    expect(errors).toEqual([]);
    await click($('.lw-date-range-filter__trigger'));
    expect($('[role="dialog"]').dataset['side']).toBe('bottom');
  });
});
