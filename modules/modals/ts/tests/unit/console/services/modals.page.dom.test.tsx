// The "All modals" page: the counts of each modal over the chosen range.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Modals from '../../../../src/console/services/modals.page.tsx';
import { fakeConsole, WithConsole } from '../../../support/console.tsx';

afterEach(() => cleanup());

const ROW = { modal: 'welcome', shown: 7, primary: 3, secondary: 1, close: 2, left: 1, replaced: 0, none: 0 };

describe('Modals page', () => {
  it('shows each modal with its shows and outcomes', async () => {
    const api = fakeConsole({ '/modals': { rows: [ROW] } });
    render(
      <WithConsole client={api.client}>
        <Modals />
      </WithConsole>,
    );
    const table = await screen.findByRole('table', { name: 'All modals' });
    const row = (await within(table).findByText('welcome')).closest('tr') as HTMLElement;
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['welcome', '7', '3', '1', '2', '1', '0', '0']);
  });

  it('reads the last 7 days at first', async () => {
    const api = fakeConsole({ '/modals': { rows: [] } });
    render(
      <WithConsole client={api.client}>
        <Modals />
      </WithConsole>,
    );
    await screen.findByText('No modal showed in this range.');
    const call = api.calls.find((c) => c.path === '/modals');
    const from = Date.parse(call?.search.get('from') ?? '');
    const to = Date.parse(call?.search.get('to') ?? '');
    expect(to - from).toBe(7 * 86_400_000);
  });

  it('reads the custom range of the URL', async () => {
    const api = fakeConsole({ '/modals': { rows: [ROW] } });
    render(
      <WithConsole client={api.client} path={`/modals?${new URLSearchParams({ range: '2026-12-01T00:00:00.000Z/2026-12-15T00:00:00.000Z' })}`}>
        <Modals />
      </WithConsole>,
    );
    await screen.findByText('welcome');
    const call = api.calls.find((c) => c.path === '/modals');
    expect([call?.search.get('from'), call?.search.get('to')]).toEqual(['2026-12-01T00:00:00.000Z', '2026-12-15T00:00:00.000Z']);
  });

  it('shows the empty state with an icon, and its action reads all time', async () => {
    const api = fakeConsole({ '/modals': { rows: [] } });
    render(
      <WithConsole client={api.client}>
        <Modals />
      </WithConsole>,
    );
    const empty = (await screen.findByText('No modal showed in this range.')).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="layers"]')).not.toBeNull();
    fireEvent.click(within(empty).getByRole('button', { name: 'Show all time' }));
    await waitFor(() => expect(api.calls.filter((c) => c.path === '/modals').some((c) => !c.search.has('from'))).toBe(true));
  });
});
