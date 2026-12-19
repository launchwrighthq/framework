// The sidebar inside the real shell: the operator footer, the parents with their child links and
// count pills, the closed groups, and the rail mode with its parent menus and count dots. A
// preference store that keeps each PUT stands in for the server across a remount.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { clearPollCache, ConsoleApp, type ConsolePageInput, consolePage, createMemoryHistory, type Me, type PageEntry } from '../../../../src/react/index.mts';
import { SIDEBAR_CLOSED_KEY, SIDEBAR_OPEN_KEY, SIDEBAR_RAIL_KEY } from '../../../../src/react/services/sidebar.tsx';
import { fakeApi, meOf, preferenceStore, type Route } from '../../../support/dom.tsx';

afterEach(cleanup);
afterEach(clearPollCache);

function page(meta: ConsolePageInput, text: string): PageEntry {
  return { page: { meta: consolePage(meta), default: () => <p>{text}</p> } };
}

/** The requests that wait: of the two pages of the Network entry, and of the Machines entry. */
const WAITING = { proxies: 3, gateways: 4, machines: 2 };

const PAGES: PageEntry[] = [
  page({ path: '/', permission: null, nav: { group: 'overview', label: 'Overview', icon: 'gauge' } }, 'overview page'),
  page({ path: '/network/proxies', permission: null, navCount: async () => WAITING.proxies, nav: { group: 'infra', label: 'Proxies', parent: 'Network', icon: 'globe', order: 10 } }, 'proxies page'),
  page({ path: '/network/gateways', permission: null, navCount: async () => WAITING.gateways, nav: { group: 'infra', label: 'Gateways', parent: 'Network', order: 20 } }, 'gateways page'),
  page({ path: '/machines', permission: null, navCount: async () => WAITING.machines, nav: { group: 'infra', label: 'Machines', icon: 'server-cog', order: 30 } }, 'machines page'),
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

/** The parent button of the Network entry. Its name holds the count while it is closed. */
const network = (): Promise<HTMLElement> => within(sidebar()).findByRole('button', { name: /^Network/ });

/** The child links of a parent: the text and the `aria-current` of each. */
function children(parent: HTMLElement): Array<[string | null, string | null]> {
  const list = document.getElementById(parent.getAttribute('aria-controls') ?? '') as HTMLElement;
  return within(list)
    .queryAllByRole('link')
    .map((a) => [a.querySelector('.lw-console-nav-label')?.textContent ?? null, a.getAttribute('aria-current')]);
}

const rail = (): Map<string, unknown> => new Map([[SIDEBAR_RAIL_KEY, true]]);

describe('Sidebar parents', () => {
  it('opens a closed parent away from its pages and goes to its first page', async () => {
    const { history } = await mount('/');
    const parent = await network();
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    expect(within(sidebar()).queryByRole('link', { name: /^Gateways/ })).toBeNull();
    fireEvent.click(parent);
    await waitFor(() => expect(history.location().pathname).toBe('/network/proxies'));
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    expect(children(parent)).toEqual([
      ['Proxies', 'page'],
      ['Gateways', null],
    ]);
  });

  it('opens the parent of the lit page on load and folds it on a click with no navigation', async () => {
    const { history } = await mount('/network/gateways');
    const parent = await network();
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    expect(children(parent)).toEqual([
      ['Proxies', null],
      ['Gateways', 'page'],
    ]);
    expect(parent.hasAttribute('data-active')).toBe(false);
    fireEvent.click(parent);
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    expect(children(parent)).toEqual([]);
    expect(parent.getAttribute('data-active')).toBe('true');
    expect(history.location().pathname).toBe('/network/gateways');
  });

  it('opens the parent again on a navigation to one of its pages', async () => {
    const { history } = await mount('/network/gateways');
    const parent = await network();
    fireEvent.click(parent);
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(within(sidebar()).getByRole('link', { name: /^Machines/ }));
    await waitFor(() => expect(history.location().pathname).toBe('/machines'));
    await act(async () => void (await history.navigate('/network/proxies')));
    await waitFor(() => expect(parent.getAttribute('aria-expanded')).toBe('true'));
  });

  it('keeps a parent that the operator opened open across a remount', async () => {
    const store = preferenceStore();
    const first = await mount('/machines', { store });
    fireEvent.click(await network());
    await waitFor(() => expect(first.api.calls.some((c) => c.method === 'PUT' && c.path === `/preferences/${SIDEBAR_OPEN_KEY}`)).toBe(true));
    first.view.unmount();
    await mount('/machines', { store });
    await waitFor(() => expect(within(sidebar()).getByRole('button', { name: /^Network/ }).getAttribute('aria-expanded')).toBe('true'));
  });

  it('shows the count of each page on its child link and the sum on the parent only while it is closed', async () => {
    await mount('/');
    const parent = await network();
    const sum = WAITING.proxies + WAITING.gateways;
    expect((await within(parent).findByLabelText(`${sum} to handle`)).textContent).toBe(String(sum));
    fireEvent.click(parent);
    await waitFor(() => expect(parent.getAttribute('aria-expanded')).toBe('true'));
    expect(parent.querySelector('.lw-console-nav-badge')).toBeNull();
    const list = document.getElementById(parent.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(within(list).getByLabelText(`${WAITING.proxies} to handle`).textContent).toBe(String(WAITING.proxies));
    expect(within(list).getByLabelText(`${WAITING.gateways} to handle`).textContent).toBe(String(WAITING.gateways));
  });

  it('shows no tab row of the parent and keeps group, entry and page in the breadcrumb', async () => {
    await mount('/network/gateways');
    await network();
    expect(document.querySelector('.lw-console-parent-tabs')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Network' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Gateways');
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect([...crumbs.querySelectorAll(':scope > span')].map((el) => el.textContent)).toEqual(['console.nav.group.infra', 'Network', 'Gateways']);
  });

  it('keeps a top entry with one page a link with its count pill', async () => {
    await mount('/');
    const machines = await within(sidebar()).findByRole('link', { name: /^Machines/ });
    expect(machines.querySelector('svg')?.getAttribute('data-icon')).toBe('server-cog');
    expect((await within(machines).findByLabelText(`${WAITING.machines} to handle`)).textContent).toBe(String(WAITING.machines));
  });
});

describe('Sidebar groups', () => {
  it('closes a group to its lit entry and keeps it closed across a remount', async () => {
    const store = preferenceStore();
    const first = await mount('/machines', { store });
    const heading = await within(sidebar()).findByRole('button', { name: 'console.nav.group.infra' });
    fireEvent.click(heading);
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    expect(within(sidebar()).queryByRole('button', { name: /^Network/ })).toBeNull();
    expect(within(sidebar()).getByRole('link', { name: /^Machines/ })).toBeTruthy();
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
    await mount('/', { store: preferenceStore(rail()) });
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    const overview = within(sidebar()).getByRole('link', { name: 'Overview' });
    fireEvent.mouseEnter(overview);
    expect(screen.getByRole('tooltip').textContent).toBe('Overview');
  });

  it('shows a count as a dot on the icon, with no number and no chevron', async () => {
    await mount('/', { store: preferenceStore(rail()) });
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    // The count text follows the label for assistive technology only; the name joins the two.
    const named = (label: string, count: number): RegExp => new RegExp(`^${label}\\s*${count} to handle$`);
    const machines = await within(sidebar()).findByRole('link', { name: named('Machines', WAITING.machines) });
    const parent = await within(sidebar()).findByRole('button', { name: named('Network', WAITING.proxies + WAITING.gateways) });
    for (const line of [machines, parent]) {
      expect(line.querySelector('.lw-console-nav-dot')?.textContent).toBe('');
      expect(line.querySelector('.lw-console-nav-badge, .lw-console-nav-chevron')).toBeNull();
    }
  });

  it('opens a menu of the pages of a parent from its icon, with the keyboard', async () => {
    const { history } = await mount('/', { store: preferenceStore(rail()) });
    await waitFor(() => expect(sidebar().getAttribute('data-rail')).toBe('true'));
    const parent = await within(sidebar()).findByRole('button', { name: /^Network/ });
    expect(parent.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.keyDown(parent, { key: 'ArrowDown' });
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.querySelector('.lw-console-nav-menu-label')?.textContent)).toEqual(['Proxies', 'Gateways']);
    await waitFor(() => expect(document.activeElement).toBe(items[0]));
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(items[1]));
    fireEvent.keyDown(items[1] as HTMLElement, { key: 'Enter' });
    await waitFor(() => expect(history.location().pathname).toBe('/network/gateways'));
    await waitFor(() => expect(parent.closest('.lw-console-nav-rail-parent')?.getAttribute('data-active')).toBe('true'));
  });
});
