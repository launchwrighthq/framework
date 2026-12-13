/** @jsxImportSource react */
// The acquisition cards of the Audience page in jsdom: the ranked rows, the Others row, the New and
// Active switch, the own range of each card and the per-day chart with its axis values.
import { clearPollCache } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { acquisition } from '../../../support/answers.mts';
import { callsTo, mountAudience } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

afterEach(() => {
  cleanup();
  clearPollCache();
});

const rowTexts = (list: HTMLElement): string[] => [...list.children].map((li) => li.textContent ?? '');

describe('AcquisitionCard', () => {
  it('shows the top five engines and folds the rest into one row', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'Users by search engine' });
    const list = await within(card).findByRole('list', { name: 'Users by search engine' });
    const answer = acquisition('engine', 'new');
    const [google] = answer.rows;
    expect(rowTexts(list)[0]).toBe(`Google${google?.value} · ${((google?.share ?? 0) * 100).toFixed(1)}%`);
    const others = within(list).getByRole('button', { name: /Other search engines/ });
    expect(others.textContent).toBe('+Other search engines2');
    expect(rowTexts(list)).toHaveLength(6);
  });

  it('opens the folded rows in place under the Others row', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'Users by search engine' });
    const list = await within(card).findByRole('list', { name: 'Users by search engine' });
    // The chart legend holds a button of the same name, so the query stays in the list.
    fireEvent.click(within(list).getByRole('button', { name: /Other search engines/ }));
    const rest = within(card).getByRole('list', { name: 'Other search engines' });
    expect(rowTexts(rest).map((t) => t.split(/\d/)[0])).toEqual(['Ecosia', 'Qwant']);
  });

  it('asks for active users after the Active switch', async () => {
    const { calls } = mountAudience();
    const card = await screen.findByRole('region', { name: 'Users by source' });
    fireEvent.click(within(card).getByRole('button', { name: 'Active' }));
    await waitFor(() => expect(callsTo(calls, '/audience/acquisition').some((u) => u.searchParams.get('by') === 'source' && u.searchParams.get('mode') === 'active')).toBe(true));
    // The new users stay on screen, dimmed, until the active answer is in. The active fixture has
    // one row, Google, so no Others row folds anything.
    await waitFor(() => expect(rowTexts(within(card).getByRole('list', { name: 'Users by source' }))).toHaveLength(1));
  });

  it('changes the range of one card and leaves the other cards alone', async () => {
    const { calls } = mountAudience();
    const card = await screen.findByRole('region', { name: 'Users by channel' });
    await within(card).findByRole('list', { name: 'Users by channel' });
    fireEvent.change(within(card).getByLabelText('Users by channel range'), { target: { value: '7d' } });
    await waitFor(() => expect(callsTo(calls, '/audience/acquisition').some((u) => u.searchParams.get('by') === 'channel' && u.searchParams.get('range') === '7d')).toBe(true));
    const weekly = callsTo(calls, '/audience/acquisition').filter((u) => u.searchParams.get('range') === '7d');
    expect(weekly.map((u) => u.searchParams.get('by'))).toEqual(['channel']);
  });

  it('draws the per-day chart with grid values and day labels', async () => {
    mountAudience();
    const card = await screen.findByRole('region', { name: 'Users by social media' });
    await within(card).findByRole('img', { name: 'Users by social media, per day' });
    const y = [...card.querySelectorAll('.lw-console-chart-tick[data-axis="y"]')].map((n) => n.textContent);
    const x = [...card.querySelectorAll('.lw-console-chart-tick[data-axis="x"]')].map((n) => n.textContent);
    // The fixture columns total 49 and 51: steps of 20 reach 60, the first grid value at or above 51.
    expect(y).toEqual(['0', '20', '40', '60']);
    expect(x).toEqual(['Dec 11', 'Dec 12']);
  });
});
