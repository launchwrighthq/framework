/** @jsxImportSource react */
// The A/B tests page of the console in jsdom: the list, the results of the test that `?name=` opens
// in a sheet, and the split write with its reason from the split dialog.
import { ConsoleApp, createConsoleClient, createMemoryHistory, type Me } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ResultsView, TestRowView } from '../../../../src/console/index.mts';
// The pages load here, because a dom test waits in fake time and a chunk arrives in real time.
import '../../../../src/console/services/abtests.page.tsx';
import { ABTESTS_PAGES } from '../../../../src/console/services/pages.mts';

afterEach(() => cleanup());

const TENANT = '0190f0f0-0000-7000-8000-000000000001';
const HERO: TestRowView = {
  name: 'home.hero',
  summary: 'The face of the home hero',
  groups: ['plain', 'bold'],
  actions: ['click'],
  goals: ['clicked'],
  split: { enabled: true, weights: { plain: 50, bold: 50 } },
  exposed: 12,
};
const RESULTS: ResultsView = {
  test: 'home.hero',
  groups: [
    { group: 'plain', exposed: 6, impressions: 9, actions: { click: 3 } },
    { group: 'bold', exposed: 6, impressions: 7, actions: { click: 4 } },
  ],
  goals: [
    {
      goal: 'clicked',
      groups: [
        { group: 'plain', reached: 3, rate: 0.5, interval: { low: 0.188, high: 0.812 }, difference: null },
        { group: 'bold', reached: 4, rate: 0.6667, interval: { low: 0.3, high: 0.903 }, difference: { value: 0.1667, low: -0.3, high: 0.55 } },
      ],
      stillOpen: 0,
    },
  ],
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function mount(permissions: string[], path = '/abtests?name=home.hero', tests: TestRowView[] = [HERO]): Call[] {
  const me: Me = {
    actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
    permissions: ['console.enter', ...permissions],
    tenant: { id: TENANT },
    environment: 'production',
    version: '1.4.0',
    release: 'r1',
    modules: ['console', 'abtests'],
  };
  const calls: Call[] = [];
  const answers: Record<string, unknown> = { 'GET /me': me, 'GET /abtests': tests, 'GET /abtests/home.hero': RESULTS, 'PUT /abtests/home.hero': { ok: true } };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'http://console.test').pathname.replace(/^\/v1\/console/, '');
    const method = init?.method ?? 'GET';
    calls.push({ method, path, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined });
    const key = `${method} ${path}`;
    if (key in answers) return Response.json(answers[key]);
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
  // The toasts stay until the test ends: no dismiss timer outlives it.
  const toasts = createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });
  render(<ConsoleApp pages={ABTESTS_PAGES} client={createConsoleClient({ fetch })} toasts={toasts} history={createMemoryHistory(path)} />);
  return calls;
}

const cells = (row: HTMLElement | null): string[] => [...(row?.querySelectorAll('td') ?? [])].map((c) => c.textContent ?? '');

describe('Abtests page', () => {
  it('lists each test with its state, split and people', async () => {
    mount(['abtests.read']);
    const table = await screen.findByRole('table', { name: 'A/B tests' });
    const row = (await within(table).findByRole('link', { name: HERO.name })).closest('tr');
    expect(cells(row)).toEqual([`${HERO.name}${HERO.summary}`, 'On', 'plain 50 / bold 50', String(HERO.exposed)]);
    expect(row?.querySelector('.lw-console-pill')?.getAttribute('data-tone')).toBe('success');
  });

  it('shows the results of the open test in a sheet with the rate, the interval and the difference', async () => {
    mount(['abtests.read']);
    const sheet = await screen.findByRole('dialog', { name: 'Results of home.hero' });
    const people = await within(sheet).findByRole('table', { name: 'People of home.hero' });
    expect(cells(within(people).getByText('bold').closest('tr'))).toEqual(['bold', '6', '7', '4']);
    const goal = screen.getByRole('table', { name: 'Goal clicked' });
    expect(cells(within(goal).getByText('bold').closest('tr'))).toEqual(['bold', '4', '66.7 %', '30.0 % to 90.3 %', '16.7 % (-30.0 % to 55.0 %)']);
  });

  it('saves a split from the dialog with its reason only when the weights add up to 100', async () => {
    const calls = mount(['abtests.read', 'abtests.write'], '/abtests');
    const table = await screen.findByRole('table', { name: 'A/B tests' });
    const row = (await within(table).findByRole('link', { name: HERO.name })).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(within(row).getByRole('menuitem', { name: 'Edit split' }));
    const dialog = await screen.findByRole('dialog', { name: 'Split of home.hero' });
    fireEvent.change(within(dialog).getByLabelText('bold'), { target: { value: '60' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'more bold' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save split' }));
    expect(await within(dialog).findByText('The weights add up to 100, not 110.')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'PUT')).toEqual([]);
    fireEvent.change(within(dialog).getByLabelText('plain'), { target: { value: '40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save split' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toEqual([{ method: 'PUT', path: '/abtests/home.hero', body: { enabled: true, weights: { plain: 40, bold: 60 }, reason: 'more bold' } }]));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Split of home.hero' })).toBeNull());
  });

  it('shows the empty state with an icon when the catalog has no test', async () => {
    mount(['abtests.read'], '/abtests', []);
    const empty = (await screen.findByText('The catalog has no A/B test.')).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="flask-conical"]')).not.toBeNull();
  });
});
