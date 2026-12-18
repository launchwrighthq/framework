// The realtime page `/online`: the figures of the users online now, the users per page, the person
// of each beat, the header counter, and the empty state.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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

function mount(rows: unknown[]) {
  const api = fakeApi([
    (c) => (c.path === '/online' ? { body: { count: rows.length, rows } } : undefined),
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
  it('counts the users, the countries and the pages online now', async () => {
    mount(ROWS);
    const strip = await screen.findByRole('group', { name: 'Online now' });
    await waitFor(() => expect(within(strip).getByText(String(ROWS.length))).toBeTruthy());
    expect(within(strip).getAllByText('2')).toHaveLength(2);
    expect(screen.getByRole('img', { name: `Online now: ${ROWS.length}` })).toBeTruthy();
  });

  it('shows a known user as a person in the list', async () => {
    mount(ROWS);
    const row = (await screen.findByText('Ada Marlowe')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Portugal')).toBeTruthy();
  });

  it('shows the empty state when nobody is online', async () => {
    mount([]);
    const empty = (await screen.findByText('Nobody is online now.', { selector: '.lw-empty-state__title' })).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="radar"]')).not.toBeNull();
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
