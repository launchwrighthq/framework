// The sidebar inside the real shell: the operator footer, the parents and their open state, and the
// rail mode. A preference store that keeps each PUT stands in for the server across a remount.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, type ConsolePageInput, consolePage, createMemoryHistory, type Me, type PageEntry } from '../../../../src/react/index.mts';
import { ICONS } from '../../../../src/react/services/icons.tsx';
import { SIDEBAR_OPEN_KEY, SIDEBAR_RAIL_KEY } from '../../../../src/react/services/sidebar.tsx';
import { fakeApi, meOf, preferenceStore, type Route } from '../../../support/dom.tsx';

afterEach(cleanup);

function page(meta: ConsolePageInput, text: string): PageEntry {
  return { page: { meta: consolePage(meta), default: () => <p>{text}</p> } };
}

const PAGES: PageEntry[] = [
  page({ path: '/', permission: null, nav: { group: 'overview', label: 'Overview', icon: 'dashboard' } }, 'overview page'),
  page({ path: '/network/proxies', permission: null, nav: { group: 'infra', label: 'Proxies', parent: 'Network', icon: 'globe', order: 10 } }, 'proxies page'),
  page({ path: '/network/gateways', permission: null, nav: { group: 'infra', label: 'Gateways', parent: 'Network', order: 20 } }, 'gateways page'),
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

describe('Sidebar parents', () => {
  it('opens a closed parent on its first entry when the operator is away from its pages', async () => {
    const { history } = await mount('/');
    const parent = await within(sidebar()).findByRole('button', { name: 'Network' });
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(parent);
    await waitFor(() => expect(history.location().pathname).toBe('/network/proxies'));
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    expect(within(sidebar()).getByRole('link', { name: 'Proxies' }).getAttribute('aria-current')).toBe('page');
  });

  it('lights a closed parent that holds the active entry and not an open one', async () => {
    await mount('/network/gateways');
    const parent = await within(sidebar()).findByRole('button', { name: 'Network' });
    expect(parent.getAttribute('data-active')).toBe('true');
    fireEvent.click(parent);
    expect(parent.getAttribute('data-active')).toBeNull();
    expect(within(sidebar()).getByRole('link', { name: 'Gateways' }).getAttribute('aria-current')).toBe('page');
  });

  it('keeps the open parents across a remount through the sidebar.open preference', async () => {
    const store = preferenceStore();
    const first = await mount('/network/gateways', { store });
    fireEvent.click(await within(sidebar()).findByRole('button', { name: 'Network' }));
    await waitFor(() => expect(first.api.calls.some((c) => c.method === 'PUT' && c.path === `/preferences/${SIDEBAR_OPEN_KEY}`)).toBe(true));
    first.view.unmount();
    await mount('/network/gateways', { store });
    await waitFor(() => expect(within(sidebar()).getByRole('button', { name: 'Network' }).getAttribute('aria-expanded')).toBe('true'));
    expect(within(sidebar()).getByRole('link', { name: 'Gateways' })).toBeTruthy();
  });
});

describe('Sidebar rail mode', () => {
  it('turns on with the brand row button and keeps the choice across a remount', async () => {
    const store = preferenceStore();
    const first = await mount('/', { store });
    const on = await within(sidebar()).findByRole('button', { name: 'Show icons only' });
    expect(on.querySelector('path')?.getAttribute('d')).toBe(ICONS['panel-left-close']);
    fireEvent.click(on);
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    expect(within(sidebar()).getByRole('button', { name: 'Show the full sidebar' }).querySelector('path')?.getAttribute('d')).toBe(ICONS['panel-left']);
    expect(sidebar().closest('.lw-console')?.getAttribute('data-rail')).toBe('true');
    first.view.unmount();
    await mount('/', { store });
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    expect(within(sidebar()).getByRole('button', { name: 'Show the full sidebar' }).getAttribute('aria-pressed')).toBe('true');
    expect(first.api.calls.some((c) => c.method === 'PUT' && c.path === `/preferences/${SIDEBAR_RAIL_KEY}`)).toBe(true);
  });

  it('gives each entry a tooltip with its label and opens a parent as a menu', async () => {
    const { history } = await mount('/', { store: preferenceStore(new Map([[SIDEBAR_RAIL_KEY, true]])) });
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    const overview = within(sidebar()).getByRole('link', { name: 'Overview' });
    fireEvent.mouseEnter(overview);
    expect(screen.getByRole('tooltip').textContent).toBe('Overview');
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Network' }));
    fireEvent.click(await within(sidebar()).findByRole('menuitem', { name: 'Gateways' }));
    await waitFor(() => expect(history.location().pathname).toBe('/network/gateways'));
  });
});
