/** @jsxImportSource react */
// The partner summary widget on a dashboard board in jsdom: the claims, the confirmed claims and
// the sums per currency of one range.
import { ConsoleApp, consolePage, createConsoleClient, createMemoryHistory } from '@launchwrighthq/console/react';
import { WidgetBoard } from '@launchwrighthq/console/react/board';
import { createToastStore } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PARTNERS_WIDGETS } from '../../../../src/console/services/pages.mts';
import { TENANT } from '../../../support/console.tsx';

afterEach(() => cleanup());

const SUMMARY = { claims: 48, confirmed: 31, earned: [{ currency: 'EUR', minor: 8000 }, { currency: 'USD', minor: 120000 }], owed: [{ currency: 'USD', minor: 213015 }] };

const dashboard = { meta: consolePage({ path: '/', permission: null, title: 'Dashboard' }), default: () => <WidgetBoard widgets={PARTNERS_WIDGETS} /> };

function mount(): Array<{ path: string; query: Record<string, string> }> {
  const calls: Array<{ path: string; query: Record<string, string> }> = [];
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const path = url.pathname.replace('/v1/console', '');
    calls.push({ path, query: Object.fromEntries(url.searchParams) });
    if (path === '/me') {
      return Response.json({ actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null }, permissions: ['console.enter', 'partners.read'], tenant: { id: TENANT }, environment: 'production', version: '1', release: 'r1', modules: ['console', 'partners'] });
    }
    if (path === '/partners-summary') return Response.json(SUMMARY);
    return Response.json({ key: 'dashboard.layout', value: null });
  };
  const toasts = createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });
  render(<ConsoleApp pages={[{ page: dashboard }]} client={createConsoleClient({ fetch })} toasts={toasts} history={createMemoryHistory('/')} />);
  return calls;
}

describe('PARTNERS_WIDGETS', () => {
  it('shows the claims and the sums of each currency over 30 days', async () => {
    const calls = mount();
    const widget = await screen.findByRole('region', { name: 'Partners' });
    expect(await within(widget).findByText('48')).toBeTruthy();
    expect(within(widget).getByText('€80.00 + $1,200.00')).toBeTruthy();
    expect(within(widget).getByText('$2,130.15')).toBeTruthy();
    expect(calls.find((c) => c.path === '/partners-summary')?.query.range).toBe('30d');
  });

  it('reads the summary again for the picked range', async () => {
    const calls = mount();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Partners: Range' }), { target: { value: 'today' } });
    await waitFor(() => expect(calls.some((c) => c.path === '/partners-summary' && c.query.range === 'today')).toBe(true));
  });
});
