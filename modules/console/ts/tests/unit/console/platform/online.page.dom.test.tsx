// The realtime page `/online`: the map of the users online now with the figures of the last 30
// minutes, the users per page and per country, the person of each beat, the header counter, and the
// empty and error states.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import Online from '../../../../src/console/platform/online.page.tsx';
import { countBy, loadWorldMap } from '../../../../src/console/shared/realtime.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, MODULES, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

beforeAll(async () => {
  await loadWorldMap();
});
afterEach(() => cleanup());

const ADA = '0190f0f0-aaaa-7000-8000-00000000beef';
const ROWS = [
  { actorId: ADA, meta: { country: 'PT', page: 'home' }, lastBeatAt: '2026-12-18T09:00:00.000Z' },
  { actorId: 'u-2', meta: { country: 'DE', page: 'home' }, lastBeatAt: '2026-12-18T09:00:00.000Z' },
  { actorId: 'u-3', meta: { country: 'DE', page: 'browse' }, lastBeatAt: '2026-12-18T09:00:00.000Z' },
];
const figures = (card: HTMLElement): string[] => [...card.querySelectorAll('.lw-console-realtime-figure-value')].map((f) => f.textContent ?? '');
const MINUTES = Array.from({ length: 30 }, (_, i) => ({ at: new Date(Date.UTC(2026, 11, 18, 8, 31 + i)).toISOString(), users: i % 4 }));

function mount(rows: unknown[], figures = { last30: 9, last5: 4, minutes: MINUTES }, status = 200) {
  const online = status === 200 ? { count: rows.length, rows, ...figures } : { error: { code: 'http.internal', message: 'down' } };
  const api = fakeApi([
    (c) => (c.path === '/online' ? { status, body: online } : undefined),
    (c) => (c.path === `/users/${ADA}` ? { body: { id: ADA, email: 'ada@example.com', displayName: 'Ada Marlowe' } } : undefined),
    (c) => (c.path.startsWith('/users/') ? { status: 404, body: { error: { code: 'auth.user.unknown', message: 'unknown' } } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['console.analytics.read', 'users.read'], { modules: MODULES })} client={api.client} history={createMemoryHistory('/online')}>
      <Online />
    </WithConsole>,
  );
}

describe('Online page', () => {
  it('shows the users of the last 30 and 5 minutes with a bar per minute', async () => {
    mount(ROWS);
    const card = await screen.findByRole('group', { name: 'Users online in the last 30 minutes' });
    await waitFor(() => expect(figures(card)).toEqual(['9', '4']));
    const bars = [...card.querySelectorAll('.lw-console-minutes-bar')].map((b) => Number(b.getAttribute('data-users')));
    expect(bars).toEqual(MINUTES.map((m) => m.users));
    expect(within(card).getByText('-30 min')).toBeTruthy();
    expect(within(card).getByText('-1 min')).toBeTruthy();
    expect(screen.getByRole('img', { name: `Online now: ${ROWS.length}` })).toBeTruthy();
  });

  it('draws a bubble per country and zooms with the buttons', async () => {
    mount(ROWS);
    const map = await screen.findByRole('img', { name: 'Users online now by country' });
    expect([...map.querySelectorAll('circle[data-country]')].map((c) => c.getAttribute('data-country')).sort()).toEqual(['DE', 'PT']);
    const box = map.closest('.lw-console-map') as HTMLElement;
    expect(box.getAttribute('data-zoom')).toBe('1.00');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(box.getAttribute('data-zoom')).toBe('1.50');
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
    expect(box.getAttribute('data-zoom')).toBe('1.00');
  });

  it('lists the users online by page and by country', async () => {
    mount(ROWS);
    const countries = await screen.findByRole('list', { name: 'Users online now by country' });
    await waitFor(() => expect(within(countries).getByText('Germany')).toBeTruthy());
    expect(within(countries).getByText('Portugal')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Users online now by page' })).getByText('browse')).toBeTruthy();
  });

  it('shows a known user as a person in the list', async () => {
    mount(ROWS);
    const row = (await screen.findByText('Ada Marlowe')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Portugal')).toBeTruthy();
  });

  it('shows zero figures and no bubbles when nobody is online', async () => {
    mount([], { last30: 0, last5: 0, minutes: MINUTES.map((m) => ({ ...m, users: 0 })) });
    const empty = (await screen.findByText('Nobody is online now.', { selector: '.lw-empty-state__title' })).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="radar"]')).not.toBeNull();
    const card = screen.getByRole('group', { name: 'Users online in the last 30 minutes' });
    expect(figures(card)).toEqual(['0', '0']);
    expect(screen.getByRole('img', { name: 'Users online now by country' }).querySelectorAll('circle')).toHaveLength(0);
  });

  it('offers a retry when the read fails', async () => {
    mount([], undefined, 500);
    const alerts = await screen.findAllByText(/The rows could not load/);
    expect(alerts.length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBe(alerts.length);
  });
});

describe('countBy', () => {
  it('counts the beats per meta value, largest first', () => {
    expect(countBy(ROWS, 'country').map((c) => [c.key, c.value])).toEqual([
      ['DE', 2],
      ['PT', 1],
    ]);
  });
});
