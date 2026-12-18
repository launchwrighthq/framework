// Picks a day in the kit date control of a console form: opens the calendar of the field, moves to
// the month of the day, and presses the day. The day is a UTC `YYYY-MM-DD`.
import { fireEvent, screen, within } from '@testing-library/react';

const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const MONTH_NAMES = Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, m, 1)));

/** The calendar on screen: its month grid and the first of its month in UTC milliseconds. */
function shownMonth(): { grid: HTMLElement; first: number } {
  const grid = document.querySelector<HTMLElement>('.lw-console-calendar-grid');
  if (grid === null) throw new Error('No calendar is open.');
  const [name = '', year = ''] = (grid.getAttribute('aria-label') ?? '').split(' ');
  return { grid, first: Date.UTC(Number(year), MONTH_NAMES.indexOf(name), 1) };
}

export function pickDate(scope: HTMLElement, label: string, day: string): void {
  fireEvent.click(within(scope).getByRole('button', { name: new RegExp(`^${label}:`) }));
  const target = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, 1);
  for (let step = 0; step < 36; step += 1) {
    const { first } = shownMonth();
    if (first === target) break;
    fireEvent.click(screen.getByRole('button', { name: first < target ? 'Next month' : 'Previous month' }));
  }
  const { grid } = shownMonth();
  expectMonth(grid, target);
  fireEvent.click(within(grid).getByRole('button', { name: new RegExp(DAY.format(Date.parse(`${day}T00:00:00Z`))) }));
}

function expectMonth(grid: HTMLElement, target: number): void {
  if (grid.getAttribute('aria-label') !== MONTH.format(target)) throw new Error(`The calendar shows ${grid.getAttribute('aria-label') ?? '?'}, not ${MONTH.format(target)}.`);
}

/** The text of the date control of `label`: the medium date, or the placeholder. */
export const dateText = (scope: HTMLElement, label: string): string => within(scope).getByRole('button', { name: new RegExp(`^${label}:`) }).textContent ?? '';
