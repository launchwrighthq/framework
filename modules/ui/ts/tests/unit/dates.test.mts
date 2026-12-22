// The server render of the date components in both kits: the closed fields and one full grid.
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToString as reactToString } from 'react-dom/server';
import { renderToString as solidToString } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import type { DateCase } from '../support/dates.mts';
import { ReactDates } from '../support/react/dates.tsx';
import { SolidDates } from '../support/solid/dates.tsx';

const kits: Array<[string, (name: DateCase) => string]> = [
  ['solid', (name) => solidToString(() => SolidDates({ name }))],
  ['react', (name) => reactToString(createElement(ReactDates, { name }))],
];

describe.each(kits)('%s date components on the server', (_kit, render) => {
  const page = (name: DateCase): Document => new JSDOM(render(name)).window.document;

  it('renders the month of the picked day with today from the page facts', () => {
    const doc = page('single');
    expect(doc.querySelectorAll('[data-day]')).toHaveLength(31);
    expect(doc.querySelector('[aria-selected="true"]')?.getAttribute('data-day')).toBe('2026-12-15');
    expect(doc.querySelector('[aria-current="date"]')?.getAttribute('data-day')).toBe('2026-12-22');
  });

  it('renders a typed date in the locale shape', () => {
    expect(page('input').querySelector('input')?.getAttribute('value')).toBe('15 Dec 2026');
  });

  it('renders the range and the zone on the closed trigger', () => {
    const trigger = page('filter').querySelector('[aria-haspopup="dialog"]');
    expect(trigger?.textContent).toBe('Created: 1 Dec to 14 Dec 2026Berlin');
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
  });
});
