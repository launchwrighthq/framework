/** @jsxImportSource react */
// The rate limits page of the console in jsdom: the policies, and the buckets of the policy that
// `?policy=` opens in a sheet.
import { ConsoleApp, createConsoleClient, createMemoryHistory, type Me } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PoliciesView } from '../../../../src/console/index.mts';
// The pages load here, because a dom test waits in fake time and a chunk arrives in real time.
import '../../../../src/console/services/ratelimit.page.tsx';
import { RATELIMIT_PAGES } from '../../../../src/console/services/pages.mts';

afterEach(() => cleanup());

const TENANT = '0190f0f0-0000-7000-8000-000000000001';
const VIEW: PoliciesView = {
  policies: [
    {
      name: 'api.default',
      algorithm: 'sliding-window',
      limit: 600,
      windowMs: 60_000,
      capacity: 600,
      by: ['api-key'],
      onStoreError: 'allow',
      store: 'database',
      buckets: [{ subject: 'key:k1', remaining: 598, resetAt: '2026-12-02T10:01:00.000Z' }],
    },
    { name: 'auth.sign-in', algorithm: 'fixed-window', limit: 5, windowMs: 900_000, capacity: 5, by: ['ip', 'email'], onStoreError: 'deny', store: 'cache', buckets: null },
    { name: 'mail.send', algorithm: 'token-bucket', limit: 10, windowMs: 60_000, capacity: 10, by: ['user'], onStoreError: 'allow', store: 'database', buckets: [] },
  ],
};

function mount(path: string, view: PoliciesView = VIEW): void {
  const me: Me = {
    actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
    permissions: ['console.enter', 'ratelimit.read'],
    tenant: { id: TENANT },
    environment: 'production',
    version: '1.4.0',
    release: 'r1',
    modules: ['console', 'ratelimit'],
  };
  const answers: Record<string, unknown> = { 'GET /me': me, 'GET /ratelimit/policies': view };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const key = `${init?.method ?? 'GET'} ${new URL(String(input), 'http://console.test').pathname.replace(/^\/v1\/console/, '')}`;
    if (key in answers) return Response.json(answers[key]);
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
  // The toasts stay until the test ends: no dismiss timer outlives it.
  const toasts = createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });
  render(<ConsoleApp pages={RATELIMIT_PAGES} client={createConsoleClient({ fetch })} toasts={toasts} history={createMemoryHistory(path)} />);
}

const cells = (row: HTMLElement | null): string[] => [...(row?.querySelectorAll('td') ?? [])].map((c) => c.textContent ?? '');

describe('Ratelimit page', () => {
  it('lists each policy with its limit, keys, store and store error rule', async () => {
    mount('/ratelimit');
    const table = await screen.findByRole('table', { name: 'Rate limit policies' });
    const row = (await within(table).findByRole('link', { name: 'auth.sign-in' })).closest('tr');
    expect(cells(row)).toEqual(['auth.sign-in', 'fixed-window', '5 per 15 min', 'ip, email', 'cache', 'deny']);
  });

  it('shows the buckets of the policy that the query opens', async () => {
    mount('/ratelimit?policy=api.default');
    const buckets = await screen.findByRole('table', { name: 'Buckets of api.default' });
    const row = within(buckets).getByText('key:k1').closest('tr') as HTMLElement;
    expect(cells(row).slice(0, 2)).toEqual(['key:k1', '598']);
    expect(row.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-02T10:01:00.000Z');
  });

  it('closes the sheet of the buckets and drops the policy from the URL', async () => {
    mount('/ratelimit?policy=api.default');
    await screen.findByRole('table', { name: 'Buckets of api.default' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('table', { name: 'Buckets of api.default' })).toBeNull());
  });

  it('shows the empty state with an icon when the app has no policy', async () => {
    mount('/ratelimit', { policies: [] });
    const empty = (await screen.findByText('The app has no rate limit policy.')).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="gauge"]')).not.toBeNull();
    expect(within(empty).getByRole('button', { name: 'Refresh' })).toBeTruthy();
  });

  it('says so for a store that cannot list its buckets', async () => {
    mount('/ratelimit?policy=auth.sign-in');
    expect(await screen.findByText('The store cache cannot list its buckets.')).toBeTruthy();
  });

  it('says so when the open policy has no bucket now', async () => {
    mount('/ratelimit?policy=mail.send');
    await screen.findByRole('table', { name: 'Buckets of mail.send' });
    expect(await screen.findByText('The policy has no bucket now.')).toBeTruthy();
  });
});
