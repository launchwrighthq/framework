// The notifications page: the rates grid above the delivery log, in its loading, ready and empty states.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Notifications from '../../../../src/console/shared/notifications.page.tsx';
import { type ConsoleClient, createMemoryHistory, formatCell, type Query } from '../../../../src/react/index.mts';
import { fakeApi, meOf, MODULES, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const RATES_LABEL = 'Open and conversion rates per type, last 30 days';
const RATE = { type: 'order.shipped', sent: 40, opened: 10, converted: 2, openRate: 0.25, conversionRate: null };
const FIGURES = { days: 30, current: { sent: 100, opened: 25, converted: 5, failed: 4 }, prior: { sent: 80, opened: 16, converted: 4, failed: 2 } };

/** Mounts the page. With `rates` undefined, the read of the rates never answers. */
function mount(rates: unknown[] | undefined): void {
  const api = fakeApi([
    (c) => (c.method === 'GET' && c.path === '/notifications/rates' ? { body: rates } : undefined),
    (c) => (c.method === 'GET' && c.path === '/notifications/figures' ? { body: FIGURES } : undefined),
    (c) => (c.method === 'GET' && c.path === '/notifications/definitions' ? { body: [] } : undefined),
    (c) => (c.method === 'GET' && c.path === '/notifications/deliveries' ? { body: { rows: [], total: 0 } } : undefined),
    preferenceRoutes,
  ]);
  const client: ConsoleClient = {
    ...api.client,
    get: <T,>(path: string, query?: Query, signal?: AbortSignal): Promise<T> =>
      rates === undefined && path === '/notifications/rates' ? new Promise<T>(() => undefined) : api.client.get<T>(path, query, signal),
  };
  render(
    <WithConsole me={meOf(['notify.read'], { modules: [...MODULES, 'notify'] })} client={client} history={createMemoryHistory('/notifications')}>
      <Notifications />
    </WithConsole>,
  );
}

describe('Notifications page', () => {
  it('draws the rates grid in its loading state while the rates read', async () => {
    mount(undefined);
    const table = await screen.findByRole('table', { name: RATES_LABEL });
    expect(table.getAttribute('data-state')).toBe('loading');
    expect(table.querySelector('tbody.lw-table-skeleton')).not.toBeNull();
  });

  it('shows one rates row per type with the counts and the rates as percents', async () => {
    mount([RATE]);
    const table = await screen.findByRole('table', { name: RATES_LABEL });
    const row = await within(table).findByRole('row', { name: new RegExp(RATE.type) });
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual([
      RATE.type,
      formatCell('number', RATE.sent),
      formatCell('number', RATE.opened),
      formatCell('percent', RATE.openRate),
      formatCell('number', RATE.converted),
      formatCell('percent', RATE.conversionRate),
    ]);
  });

  it('shows the counts of the last 30 days in the stat strip with their change against the 30 days before', async () => {
    mount([RATE]);
    const strip = await screen.findByRole('group', { name: 'Notifications, last 30 days' });
    await waitFor(() => expect(within(strip).getByText('100')).toBeTruthy());
    expect(within(strip).getByText('25%')).toBeTruthy();
    // Sent 100 against 80; the open rate 25% against 20%; failed 4 against 2, where a rise is bad news.
    expect(within(strip).getByLabelText('+25.0% against the prior period')).toBeTruthy();
    expect(within(strip).getByLabelText('+5.0 pt against the prior period')).toBeTruthy();
    expect(within(strip).getByLabelText('+100.0% against the prior period').getAttribute('data-good')).toBe('false');
    expect(strip.querySelectorAll('.lw-console-compare')).toHaveLength(3);
  });

  it('shows the empty text when no notification was sent', async () => {
    mount([]);
    expect(await screen.findByText('No notification was sent in the last 30 days.')).toBeTruthy();
  });
});
