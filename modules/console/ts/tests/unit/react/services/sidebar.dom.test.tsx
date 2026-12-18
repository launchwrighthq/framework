// The sidebar inside the real shell: the operator footer, the top entries with their tabs and count
// badges, the closed groups, and the rail mode. A preference store that keeps each PUT stands in for
// the server across a remount.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { clearPollCache, ConsoleApp, type ConsolePageInput, consolePage, createMemoryHistory, type Me, type PageEntry } from '../../../../src/react/index.mts';
import { SIDEBAR_CLOSED_KEY, SIDEBAR_RAIL_KEY } from '../../../../src/react/services/sidebar.tsx';
import { fakeApi, meOf, preferenceStore, type Route } from '../../../support/dom.tsx';

afterEach(cleanup);
afterEach(clearPollCache);

function page(meta: ConsolePageInput, text: string): PageEntry {
  return { page: { meta: consolePage(meta), default: () => <p>{text}</p> } };
}

/** The requests of the Network entry that wait, from `navCount` of its two pages. */
const WAITING = { proxies: 3, gateways: 4 };

const PAGES: PageEntry[] = [
  page({ path: '/', permission: null, nav: { group: 'overview', label: 'Overview', icon: 'gauge' } }, 'overview page'),
  page({ path: '/network/proxies', permission: null, navCount: async () => WAITING.proxies, nav: { group: 'infra', label: 'Proxies', parent: 'Network', icon: 'globe', order: 10 } }, 'proxies page'),
  page({ path: '/network/gateways', permission: null, navCount: async () => WAITING.gateways, nav: { group: 'infra', label: 'Gateways', parent: 'Network', order: 20 } }, 'gateways page'),
  page({ path: '/machines', permission: null, nav: { group: 'infra', label: 'Machines', icon: 'server-cog', order: 30 } }, 'machines page'),
];

const OPERATOR: Me['operator'] = { name: 'Anna Kowalska', email: 'anna@example.test', role: 'owner' };

async function mount(path: string, opts: { store?: Route; operator?: Me['operator'] | null; signOut?: () => Promise<void> } = {}) {
  const operator = opts.operator === null ? {} : { operator: opts.operator ?? OPERATOR };
  const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter'], operator) } : undefined), opts.store ?? preferenceStore()]);
  const history = createMemoryHistory(path);
  const signIn = { client: { methods: async () => ['password'], password: async () => 'session' as const, totp: async () => undefined, signOut: opts.signOut ?? (async () => undefined) } };
  const view = render(<ConsoleApp pages={PAGES} client={api.client} history={history} signIn={signIn} staleBundle={false} brand="podcasts" />);
  await screen.findByRole('navigation', { name: 'Console navigation' });
  return { api, history, view };
}

const sidebar = (): HTMLElement => document.getElementById('lw-console-sidebar') as HTMLElement;

describe('Sidebar footer', () => {
  it('shows the initials, the name and the role of the operator', async () => {
    await mount('/');
    const footer = await screen.findByTestId('console-operator');
    expect(within(footer).getByRole('img', { name: 'Anna Kowalska' }).textContent).toBe('AK');
    expect(within(footer).getByText('Anna Kowalska')).toBeTruthy();
    expect(within(footer).getByText('owner')).toBeTruthy();
  });

  it('shows the email when the operator has no name', async () => {
    await mount('/', { operator: { name: null, email: 'anna@example.test', role: null } });
    const footer = await screen.findByTestId('console-operator');
    expect(within(footer).getByText('anna@example.test')).toBeTruthy();
  });

  it('shows the user id when the me answer has no operator block', async () => {
    await mount('/', { operator: null });
    const footer = await screen.findByTestId('console-operator');
    expect(within(footer).getByText('u-1')).toBeTruthy();
  });

  it('signs out from the footer button and has no sign-out button in the header', async () => {
    const calls: string[] = [];
    const { history } = await mount('/', { signOut: async () => void calls.push('out') });
    const footer = await screen.findByTestId('console-operator');
    expect(within(document.querySelector('.lw-console-header') as HTMLElement).queryByRole('button', { name: 'Sign out' })).toBeNull();
    fireEvent.click(within(footer).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(history.location().pathname).toBe('/sign-in'));
    expect(calls).toEqual(['out']);
  });
});

describe('Sidebar top entries', () => {
  it('shows a parent as one link to its first page and no link per page', async () => {
    const { history } = await mount('/');
    const entry = await within(sidebar()).findByRole('link', { name: /^Network/ });
    expect(within(sidebar()).queryByRole('link', { name: 'Gateways' })).toBeNull();
    fireEvent.click(entry);
    await waitFor(() => expect(history.location().pathname).toBe('/network/proxies'));
    expect(entry.getAttribute('aria-current')).toBe('page');
  });

  it('shows the pages of the lit parent as tabs that keep their own paths', async () => {
    const { history } = await mount('/network/gateways');
    const tabs = await screen.findByRole('navigation', { name: 'Network' });
    expect(within(tabs).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('aria-current')])).toEqual([
      ['Proxies', null],
      ['Gateways', 'page'],
    ]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Network');
    fireEvent.click(within(tabs).getByRole('link', { name: 'Proxies' }));
    await waitFor(() => expect(history.location().pathname).toBe('/network/proxies'));
  });

  it('badges a parent with the sum of the counts of its pages', async () => {
    await mount('/');
    const badge = await within(sidebar()).findByLabelText(`${WAITING.proxies + WAITING.gateways} to handle`);
    expect(badge.textContent).toBe(String(WAITING.proxies + WAITING.gateways));
  });

  it('draws the lucide icon that each entry names', async () => {
    await mount('/');
    const machines = await within(sidebar()).findByRole('link', { name: 'Machines' });
    expect(machines.querySelector('svg')?.getAttribute('data-icon')).toBe('server-cog');
  });
});

describe('Sidebar groups', () => {
  it('closes a group to its lit entry and keeps it closed across a remount', async () => {
    const store = preferenceStore();
    const first = await mount('/machines', { store });
    const heading = await within(sidebar()).findByRole('button', { name: 'console.nav.group.infra' });
    fireEvent.click(heading);
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    expect(within(sidebar()).queryByRole('link', { name: /^Network/ })).toBeNull();
    expect(within(sidebar()).getByRole('link', { name: 'Machines' })).toBeTruthy();
    await waitFor(() => expect(first.api.calls.some((c) => c.method === 'PUT' && c.path === `/preferences/${SIDEBAR_CLOSED_KEY}`)).toBe(true));
    first.view.unmount();
    await mount('/machines', { store });
    await waitFor(() => expect(within(sidebar()).getByRole('button', { name: 'console.nav.group.infra' }).getAttribute('aria-expanded')).toBe('false'));
  });

  it('gives the first group no heading', async () => {
    await mount('/');
    const region = await within(sidebar()).findByRole('region', { name: 'Overview' });
    expect(within(region).queryByRole('heading')).toBeNull();
  });
});

describe('Sidebar rail mode', () => {
  it('turns on with the brand row button and keeps the choice across a remount', async () => {
    const store = preferenceStore();
    const first = await mount('/', { store });
    const on = await within(sidebar()).findByRole('button', { name: 'Show icons only' });
    expect(on.querySelector('svg')?.getAttribute('data-icon')).toBe('panel-left-close');
    fireEvent.click(on);
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    expect(within(sidebar()).getByRole('button', { name: 'Show the full sidebar' }).querySelector('svg')?.getAttribute('data-icon')).toBe('panel-left');
    expect(sidebar().closest('.lw-console')?.getAttribute('data-rail')).toBe('true');
    first.view.unmount();
    await mount('/', { store });
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    expect(within(sidebar()).getByRole('button', { name: 'Show the full sidebar' }).getAttribute('aria-pressed')).toBe('true');
    expect(first.api.calls.some((c) => c.method === 'PUT' && c.path === `/preferences/${SIDEBAR_RAIL_KEY}`)).toBe(true);
  });

  it('gives each entry a tooltip with its label', async () => {
    await mount('/', { store: preferenceStore(new Map([[SIDEBAR_RAIL_KEY, true]])) });
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    const overview = within(sidebar()).getByRole('link', { name: 'Overview' });
    fireEvent.mouseEnter(overview);
    expect(screen.getByRole('tooltip').textContent).toBe('Overview');
  });
});
