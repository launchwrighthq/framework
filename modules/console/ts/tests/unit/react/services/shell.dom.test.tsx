// The shell with the real generic pages, for an operator with and without leaves. A page whose
// permission the operator lacks is in neither the sidebar nor the route table.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The pages load here, because a dom test waits in fake time and a chunk arrives in real time.
import '../../../../src/console/platform/online.page.tsx';
import '../../../../src/console/shared/admins.page.tsx';
import '../../../../src/console/shared/audit.page.tsx';
import '../../../../src/console/shared/dashboard.page.tsx';
import '../../../../src/console/shared/roles.page.tsx';
import {
  buildRouteTable,
  ConsoleApp,
  consolePage,
  createMemoryHistory,
  createStaleBundleReload,
  lazyPage,
  environmentTone,
  genericPages,
  type PageEntry,
  refreshAll,
  resolveRoute,
  useConsole,
  usePoll,
  useUnsavedChanges,
} from '../../../../src/react/index.mts';
import { fakeApi, meOf, MODULES, preferenceRoutes, type Route, T1, WIDE_ONLY } from '../../../support/dom.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const ROLES = {
  rows: [{ id: 'r-1', slug: 'editor', label: 'Editor', tenantId: null, permissions: ['roles.read'], owner: false }],
  catalogue: ['console.enter', 'roles.read', 'roles.write'],
};

const FULL = ['console.enter', 'roles.read', 'roles.write', 'audit.read', 'console.settings.read', 'console.analytics.read'];
const NO_ROLES = ['console.enter', 'audit.read'];

function routes(permissions: string[], extra: Partial<Parameters<typeof meOf>[1]> = {}, release = 'r1'): Route[] {
  return [
    (c) => (c.path === '/me' ? { body: meOf(permissions, extra), headers: { 'x-lw-release': release } } : undefined),
    (c) => (c.path === '/roles' ? { body: ROLES, headers: { 'x-lw-release': release } } : undefined),
    (c) => (c.path === '/audit' ? { body: { rows: [], nextCursor: null } } : undefined),
    preferenceRoutes,
  ];
}

async function mount(permissions: string[], path: string, opts: { tenant?: boolean; modules?: string[]; pages?: PageEntry[] } = {}) {
  const generic = await genericPages();
  const api = fakeApi(routes(permissions, opts.modules ? { modules: opts.modules } : {}));
  const history = createMemoryHistory(path);
  render(<ConsoleApp pages={[...generic, ...(opts.pages ?? [])]} client={api.client} history={history} tenant={opts.tenant ?? false} />);
  const nav = await screen.findByRole('navigation', { name: 'Console navigation' });
  return { nav, history, api };
}

/** The labels of the sidebar lines: the links, and the parent buttons that show the pages of a top entry. */
const linkNames = (nav: HTMLElement): string[] =>
  [...nav.querySelectorAll('a, .lw-console-nav-parent')].map((el) => el.querySelector('.lw-console-nav-label')?.textContent ?? el.textContent ?? '');

describe('ConsoleApp shell', () => {
  it('shows the pages of the held leaves in the sidebar and opens one', async () => {
    const { nav } = await mount(FULL, '/roles');
    const links = linkNames(nav);
    expect(links).toEqual(expect.arrayContaining(['Dashboard', 'Realtime', 'Operations', 'Admins', 'Settings']));
    expect(links).not.toContain('Integrations');
    expect(await screen.findByRole('heading', { level: 1, name: 'Roles and permissions' })).toBeTruthy();
    expect(await screen.findByText('Editor')).toBeTruthy();
    expect(within(nav).getByRole('button', { name: 'Admins' }).getAttribute('aria-expanded')).toBe('true');
    expect(within(nav).getByRole('link', { name: 'Roles and permissions' }).getAttribute('aria-current')).toBe('page');
  });

  it('leaves a page out of the sidebar and the route table without its leaf', async () => {
    const { nav, api } = await mount(NO_ROLES, '/roles');
    expect(linkNames(nav)).not.toContain('Admins');
    expect(linkNames(nav)).toContain('Operations');
    expect(await screen.findByTestId('console-not-found')).toBeTruthy();
    expect(api.calls.some((c) => c.path === '/roles')).toBe(false);
  });

  it('builds the same table without a route for the missing leaf', async () => {
    const pages = await genericPages();
    const table = buildRouteTable({ pages, permissions: NO_ROLES, modules: MODULES, tenant: false });
    const paths = table.routes.map((r) => r.path);
    expect(paths).not.toContain('/roles');
    expect(paths).not.toContain('/admins');
    expect(paths).toContain('/audit');
    expect(resolveRoute(table, '/roles')).toBeNull();
    expect(table.nav.flatMap((g) => g.items.map((i) => i.path))).not.toContain('/roles');
    const full = buildRouteTable({ pages, permissions: FULL, modules: MODULES, tenant: false });
    expect(full.routes.map((r) => r.path)).toContain('/roles');
  });

  it('registers a generic page only when its module is installed', async () => {
    const pages = await genericPages();
    const without = buildRouteTable({ pages, permissions: ['console.enter', 'approvals.read'], modules: MODULES, tenant: false });
    expect(without.routes.map((r) => r.path)).not.toContain('/approvals');
    const withIt = buildRouteTable({ pages, permissions: ['console.enter', 'approvals.read'], modules: [...MODULES, 'approvals'], tenant: false });
    expect(withIt.routes.map((r) => r.path)).toEqual(expect.arrayContaining(['/approvals', '/approvals/:id']));
    expect(resolveRoute(withIt, '/approvals/abc')?.params).toEqual({ id: 'abc' });
  });

  it('leaves platform pages out of the tenant console', async () => {
    const { nav } = await mount(FULL, '/settings', { tenant: true });
    expect(within(nav).getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/sessions');
    expect(linkNames(nav)).toContain('Admins');
    expect(await screen.findByTestId('console-not-found')).toBeTruthy();
  });

  it('lets a project page replace a generic page with the same path', async () => {
    const own: PageEntry = { page: { meta: consolePage({ path: '/audit', permission: null, nav: { group: 'operations', label: 'Our audit' } }), default: () => <p>own audit</p> } };
    const { nav } = await mount(NO_ROLES, '/audit', { pages: [own] });
    expect(linkNames(nav)).toContain('Our audit');
    expect(linkNames(nav)).not.toContain('Audit log');
    expect(await screen.findByText('own audit')).toBeTruthy();
  });

  it('navigates with the sidebar and shows the environment badge', async () => {
    const { nav, history } = await mount(FULL, '/');
    fireEvent.click(within(nav).getByRole('link', { name: 'Operations' }));
    await waitFor(() => expect(history.location().pathname).toBe('/audit'));
    expect(await screen.findByRole('table', { name: 'Audit log' })).toBeTruthy();
    expect(screen.getByText('production').getAttribute('data-environment')).toBe('production');
    expect(screen.getByText('1.4.0 (r1)').getAttribute('data-release')).toBe('r1');
  });

  it('shows the sidebar group and the page title in the breadcrumb', async () => {
    await mount(FULL, '/roles');
    const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(crumbs.textContent).toBe('SetupAdminsRoles and permissions');
  });

  it('names the group, the lit section entry and the tab title in the breadcrumb', async () => {
    const tab = (path: string, label: string, nav: boolean): PageEntry => ({
      page: {
        meta: consolePage({ path, permission: null, title: label, section: 'Settings', tab: { label }, ...(nav ? { nav: { group: 'access', label: 'Settings' } } : {}) }),
        default: () => <p>{`${label} tab`}</p>,
      },
    });
    const { nav } = await mount(NO_ROLES, '/settings/connections', { pages: [tab('/settings', 'General', true), tab('/settings/connections', 'Connections', false)] });
    const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect([...crumbs.querySelectorAll('span')].map((s) => s.textContent)).toEqual(['Access', 'Settings', 'Connections']);
    const lit = within(nav)
      .getAllByRole('link', { name: 'Settings' })
      .find((a) => a.getAttribute('aria-current') === 'page');
    expect(lit?.getAttribute('href')).toBe('/settings');
  });

  it('names a label once when the page title repeats its top entry', async () => {
    // The online page is the one page of the Realtime top entry, and its title is "Realtime" too.
    await mount(FULL, '/online');
    const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect([...crumbs.querySelectorAll('span')].map((s) => s.textContent)).toEqual(['Overview', 'Realtime', 'Online users']);
  });

  it('opens the drawer with the menu button and closes it on navigation', async () => {
    const { nav, history } = await mount(FULL, '/');
    const menu = screen.getByRole('button', { name: 'Open the menu' });
    const shell = menu.closest('.lw-console');
    fireEvent.click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(shell?.getAttribute('data-nav')).toBe('open');
    fireEvent.click(within(nav).getByRole('link', { name: 'Operations' }));
    await waitFor(() => expect(history.location().pathname).toBe('/audit'));
    await waitFor(() => expect(shell?.getAttribute('data-nav')).toBe('closed'));
  });

  it('closes the drawer with its close button and gives the focus back to the menu button', async () => {
    await mount(FULL, '/');
    const menu = screen.getByRole('button', { name: 'Open the menu' });
    fireEvent.click(menu);
    const close = screen.getByRole('button', { name: 'Close the menu' });
    close.focus();
    fireEvent.click(close);
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menu);
  });

  it('closes the drawer on a click on the link of the current page', async () => {
    const { nav } = await mount(FULL, '/audit');
    const menu = screen.getByRole('button', { name: 'Open the menu' });
    fireEvent.click(menu);
    fireEvent.click(within(nav).getByRole('link', { name: 'Operations' }));
    expect(menu.getAttribute('aria-expanded')).toBe('false');
  });

  it('asks before a sidebar click leaves a page with unsaved changes', async () => {
    const Dirty = (): ReactNode => {
      useUnsavedChanges(true);
      return <p>dirty form</p>;
    };
    const { nav, history } = await mount(FULL, '/', { pages: [ownPage('/', Dirty)] });
    await screen.findByText('dirty form');
    fireEvent.click(within(nav).getByRole('link', { name: 'Operations' }));
    const question = await screen.findByRole('alertdialog', { name: 'Unsaved changes' });
    expect(history.location().pathname).toBe('/');
    fireEvent.click(within(question).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(history.location().pathname).toBe('/audit'));
  });

  it('turns the refresh icon until the refreshed reads end, on a full turn', async () => {
    const answers: Array<() => void> = [];
    const Reads = (): ReactNode => {
      usePoll(() => new Promise<string>((resolve) => answers.push(() => resolve('ok'))), null);
      return <p>reads</p>;
    };
    await mount(FULL, '/', { pages: [ownPage('/', Reads)] });
    await screen.findByText('reads');
    await act(async () => answers[0]?.());
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    expect(refresh.getAttribute('data-turning')).toBeNull();
    fireEvent.click(refresh);
    await waitFor(() => expect([refresh.getAttribute('data-turning'), refresh.getAttribute('aria-busy')]).toEqual(['true', 'true']));
    await act(async () => answers[1]?.());
    await waitFor(() => expect(refresh.getAttribute('aria-busy')).toBeNull());
    expect(refresh.getAttribute('data-turning')).toBe('true');
    // React listens for the prefixed name in jsdom, which has no AnimationEvent.
    for (const name of ['animationiteration', 'webkitAnimationIteration']) fireEvent(refresh, new Event(name, { bubbles: true }));
    expect(refresh.getAttribute('data-turning')).toBeNull();
  });

  it('sets the dark theme on the root element and stores the choice', async () => {
    await mount(FULL, '/');
    fireEvent.click(screen.getByRole('button', { name: 'Dark theme', ...WIDE_ONLY }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('lw-console-theme')).toBe('dark');
    fireEvent.click(screen.getByRole('button', { name: 'Use the system theme', ...WIDE_ONLY }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(window.localStorage.getItem('lw-console-theme')).toBeNull();
  });

  it('shows the no-access screen on 403 and the signed-out screen on 401', async () => {
    const forbidden = fakeApi([(c) => (c.path === '/me' ? { status: 403, body: { error: { code: 'api.permission.denied', message: 'no' } } } : undefined)]);
    render(<ConsoleApp pages={[]} client={forbidden.client} history={createMemoryHistory('/')} />);
    expect(await screen.findByTestId('console-no-access')).toBeTruthy();
    cleanup();
    const out = fakeApi([(c) => (c.path === '/me' ? { status: 401, body: { error: { code: 'api.auth.required', message: 'no' } } } : undefined)]);
    render(<ConsoleApp pages={[]} client={out.client} history={createMemoryHistory('/')} />);
    expect(await screen.findByTestId('console-signed-out')).toBeTruthy();
  });

  it('draws the no-access and failed screens in the screen frame with the brand', async () => {
    const forbidden = fakeApi([(c) => (c.path === '/me' ? { status: 403, body: { error: { code: 'api.permission.denied', message: 'no' } } } : undefined)]);
    render(<ConsoleApp pages={[]} client={forbidden.client} history={createMemoryHistory('/')} brand="Podcasts" />);
    const denied = await screen.findByTestId('console-no-access');
    expect(denied.classList.contains('lw-console-screen')).toBe(true);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('No console access');
    expect(denied.textContent).toContain('Podcasts');
    cleanup();
    const broken = fakeApi([(c) => (c.path === '/me' ? { status: 500, body: { error: { code: 'http.500', message: 'boom' } } } : undefined)]);
    render(<ConsoleApp pages={[]} client={broken.client} history={createMemoryHistory('/')} />);
    const failed = await screen.findByTestId('console-failed');
    expect(within(failed).getByRole('alert').textContent).toContain('The console could not load: boom');
    expect(within(failed).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('draws the logo of a brand as the mark of the sidebar and of the screens', async () => {
    const brand = { name: 'Mailer', logo: '/logo-mark.svg' };
    const api = fakeApi(routes(FULL));
    render(<ConsoleApp pages={await genericPages()} client={api.client} history={createMemoryHistory('/roles')} brand={brand} />);
    await screen.findByRole('navigation', { name: 'Console navigation' });
    const row = document.querySelector('.lw-console-brand') as HTMLElement;
    expect(row.querySelector('img.lw-console-mark')?.getAttribute('src')).toBe(brand.logo);
    expect(row.querySelector('.lw-console-brand-name')?.textContent).toBe(brand.name);
    cleanup();
    const forbidden = fakeApi([(c) => (c.path === '/me' ? { status: 403, body: { error: { code: 'api.permission.denied', message: 'no' } } } : undefined)]);
    render(<ConsoleApp pages={[]} client={forbidden.client} history={createMemoryHistory('/')} brand={brand} />);
    const denied = await screen.findByTestId('console-no-access');
    expect(denied.querySelector('.lw-console-screen-brand img')?.getAttribute('src')).toBe(brand.logo);
    expect(denied.querySelector('.lw-console-screen-brand')?.textContent).toBe(brand.name);
  });

  it('shows the release toast when an answer brings a new release', async () => {
    vi.stubEnv('LW_RELEASE', 'r1');
    const generic = await genericPages();
    let release = 'r1';
    const api = fakeApi([
      (c) => (c.path === '/me' ? { body: meOf(FULL), headers: { 'x-lw-release': release } } : undefined),
      (c) => (c.path === '/roles' ? { body: ROLES, headers: { 'x-lw-release': release } } : undefined),
      preferenceRoutes,
    ]);
    const history = createMemoryHistory('/admins');
    render(<ConsoleApp pages={generic} client={api.client} history={history} />);
    await screen.findByRole('navigation', { name: 'Console navigation' });
    expect(screen.queryByText('A new version of the console is out.')).toBeNull();
    release = 'r2';
    await act(async () => {
      await history.navigate('/roles');
    });
    expect(await screen.findByText('A new version of the console is out.')).toBeTruthy();
  });
});

describe('ConsoleApp release toast against the bundle stamp', () => {
  async function mountRelease(bundle: string, server: string): Promise<void> {
    vi.stubEnv('LW_RELEASE', bundle);
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(FULL, { release: server }), headers: { 'x-lw-release': server } } : undefined), preferenceRoutes]);
    render(<ConsoleApp pages={[ownPage('/', () => <p>home</p>)]} client={api.client} history={createMemoryHistory('/')} />);
    await screen.findByText('home');
  }

  it('shows a persistent toast with Reload at once when a stale bundle loads after a deploy', async () => {
    await mountRelease('1841-aaaaaaa', '1842-bbbbbbb');
    const toast = screen.getByText('A new version of the console is out.').closest<HTMLElement>('.lw-toast--persistent');
    expect(within(toast as HTMLElement).getByRole('button', { name: 'Reload' })).toBeTruthy();
    fireEvent.click(within(toast as HTMLElement).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('A new version of the console is out.')).toBeNull();
  });

  it('shows the toast after a rollback to an older release', async () => {
    await mountRelease('1842-bbbbbbb', '1841-aaaaaaa');
    expect(screen.getByText('A new version of the console is out.')).toBeTruthy();
  });

  it('shows nothing for a dev bundle', async () => {
    await mountRelease('', '1842-bbbbbbb');
    expect(screen.queryByText('A new version of the console is out.')).toBeNull();
  });

  it('refuses the removed release prop', () => {
    const props = { pages: [], release: 'r1' } as unknown as Parameters<typeof ConsoleApp>[0];
    expect(() => ConsoleApp(props)).toThrow('the release prop is removed');
  });
});

function ownPage(path: string, component: () => ReactNode, nav = true): PageEntry {
  return { page: { meta: consolePage({ path, permission: null, ...(nav ? { nav: { group: 'overview', label: `page ${path}` } } : {}) }), default: component } };
}

describe('ConsoleApp session end, impersonation and page errors', () => {
  it('shows the signed-out screen at once when a page read answers 401', async () => {
    const ended: string[] = [];
    const api = fakeApi([
      (c) => (c.path === '/me' ? { body: meOf(FULL) } : undefined),
      (c) => (c.path === '/roles' ? { status: 401, body: { error: { code: 'api.auth.required', message: 'no' } } } : undefined),
      preferenceRoutes,
    ]);
    render(<ConsoleApp pages={await genericPages()} client={api.client} history={createMemoryHistory('/roles')} onUnauthorized={() => ended.push('end')} />);
    expect(await screen.findByTestId('console-signed-out')).toBeTruthy();
    expect(api.calls.filter((c) => c.path === '/me')).toHaveLength(1);
    expect(ended).toEqual(['end']);
  });

  it('shows no answer of the previous tenant after a tenant switch', async () => {
    const T2 = '0190f0f0-0000-7000-8000-000000000002';
    let tenant = T1;
    const api = fakeApi([
      (c) => (c.path === '/me' ? { body: meOf(FULL, { tenant: { id: tenant } }) } : undefined),
      (c) => (c.path === '/stats' && tenant === T1 ? { body: { text: 'stats of one' } } : undefined),
      preferenceRoutes,
    ]);
    const Stats = (): ReactNode => {
      const { client } = useConsole();
      const poll = usePoll((signal) => client.get<{ text: string }>('/stats', undefined, signal), null, { cacheKey: 'stats' });
      return <p data-testid="stats">{poll.data?.text ?? 'none'}</p>;
    };
    const tenants = {
      list: async () => [
        { id: T1, name: 'One' },
        { id: T2, name: 'Two' },
      ],
      switchTo: (id: string) => {
        tenant = id;
        refreshAll();
      },
    };
    render(<ConsoleApp pages={[ownPage('/', Stats)]} client={api.client} history={createMemoryHistory('/')} tenants={tenants} />);
    await waitFor(() => expect(screen.getByTestId('stats').textContent).toBe('stats of one'));
    const select = await screen.findByLabelText<HTMLSelectElement>('Tenant');
    fireEvent.change(select, { target: { value: T2 } });
    await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>('Tenant').value).toBe(T2));
    await waitFor(() => expect(api.calls.filter((c) => c.path === '/stats')).toHaveLength(3));
    expect(screen.getByTestId('stats').textContent).toBe('none');
  });

  it('shows the impersonation banner and stops the impersonation', async () => {
    let impersonating = true;
    const api = fakeApi([
      (c) =>
        c.path === '/me'
          ? { body: meOf(FULL, { actor: { userId: 'u-target', tenantId: T1, via: 'session', impersonatorId: impersonating ? 'u-operator' : null } }) }
          : undefined,
      (c) => {
        if (c.path !== '/impersonate/stop') return undefined;
        impersonating = false;
        return { body: { restored: true } };
      },
      preferenceRoutes,
    ]);
    render(<ConsoleApp pages={[ownPage('/', () => <p>home</p>)]} client={api.client} history={createMemoryHistory('/')} />);
    const banner = await screen.findByTestId('console-impersonation');
    expect(banner.getAttribute('role')).toBe('alert');
    expect(banner.textContent).toContain('You act as user u-target.');
    fireEvent.click(within(banner).getByRole('button', { name: 'Stop acting as this user' }));
    await waitFor(() => expect(screen.queryByTestId('console-impersonation')).toBeNull());
    expect(api.calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/impersonate/stop']);
  });

  it('shows the crash screen in the page frame and keeps the shell', async () => {
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(FULL) } : undefined), preferenceRoutes]);
    const history = createMemoryHistory('/broken');
    const Broken = (): ReactNode => {
      throw new Error('cannot read rows');
    };
    render(
      <ConsoleApp
        pages={[ownPage('/broken', Broken), ownPage('/', () => <p>home</p>)]}
        client={api.client}
        history={history}
        staleBundle={false}
      />,
    );
    const crash = await screen.findByTestId('console-crash');
    expect(crash.textContent).toContain('cannot read rows');
    const nav = screen.getByRole('navigation', { name: 'Console navigation' });
    fireEvent.click(within(nav).getByRole('link', { name: 'page /' }));
    expect(await screen.findByText('home')).toBeTruthy();
    expect(screen.queryByTestId('console-crash')).toBeNull();
  });

  it('reloads the tab once when the lazy chunk of a page is gone', async () => {
    const reloads: string[] = [];
    const staleBundle = createStaleBundleReload({
      storage: memoryStorage(),
      navigate: () => void reloads.push('reload'),
      location: { pathname: '/old', search: '', hash: '' },
    });
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(FULL) } : undefined), preferenceRoutes]);
    const Missing = (): ReactNode => {
      throw new TypeError('Failed to fetch dynamically imported module: /assets/roles-3f2a.js');
    };
    render(<ConsoleApp pages={[ownPage('/old', Missing)]} client={api.client} history={createMemoryHistory('/old')} staleBundle={staleBundle} />);
    expect(await screen.findByTestId('console-reloading')).toBeTruthy();
    expect(reloads).toEqual(['reload']);
  });

  it('shows the crash screen of a gone chunk after the one reload, and the menu still leads away', async () => {
    // The document before this one spent the reload of the tab.
    const options = { storage: memoryStorage(), navigate: () => undefined, location: { pathname: '/old', search: '', hash: '' } };
    createStaleBundleReload(options).reload();
    const staleBundle = createStaleBundleReload(options);
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(FULL) } : undefined), preferenceRoutes]);
    const gone = lazyPage(consolePage({ path: '/old', permission: null }), () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/old-3f2a.js')));
    render(<ConsoleApp pages={[{ page: gone }, ownPage('/', () => <p>home</p>)]} client={api.client} history={createMemoryHistory('/old')} staleBundle={staleBundle} />);
    const crash = await screen.findByTestId('console-crash');
    expect(crash.textContent).toContain('/assets/old-3f2a.js');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Console navigation' })).getByRole('link', { name: 'page /' }));
    expect(await screen.findByText('home')).toBeTruthy();
  });
});

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

describe('environmentTone', () => {
  it('marks staging as a warning and production as an error', () => {
    expect(environmentTone('staging')).toBe('warning');
    expect(environmentTone('production')).toBe('error');
    expect(environmentTone('development')).toBe('neutral');
  });
});

function memberPage(path: string, permission: string | null, group: string, feature?: string): PageEntry {
  const meta = consolePage({ path, permission, kinds: ['member'], ...(feature !== undefined ? { feature } : {}), nav: { group, label: `page ${path}` } });
  return { page: { meta, default: () => <p>{`member ${path}`}</p> } };
}

const MEMBER_PAGES = [
  memberPage('/', 'overview.read', 'overview'),
  memberPage('/broadcasts', 'broadcasts.read', 'audience', 'broadcasts'),
  memberPage('/members', 'members.read', 'setup'),
  memberPage('/settings', null, 'setup'),
];

describe('ConsoleApp of a console kind', () => {
  it('lands a member without the overview leaf on the first page they hold', async () => {
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['members.read'], { kind: 'member', features: [] }) } : undefined), preferenceRoutes]);
    const history = createMemoryHistory('/');
    render(<ConsoleApp kind="member" groups={['overview', 'grow', 'audience', 'money', 'setup']} pages={MEMBER_PAGES} client={api.client} history={history} signIn={false} staleBundle={false} />);
    expect(await screen.findByText('member /members')).toBeTruthy();
    expect(history.entries).toEqual([{ pathname: '/members', search: '' }]);
    expect(screen.queryByRole('link', { name: 'page /broadcasts' })).toBeNull();
  });

  it('mounts a page with a feature switch only while the switch is on', async () => {
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['overview.read', 'broadcasts.read'], { kind: 'member', features: ['broadcasts'] }) } : undefined), preferenceRoutes]);
    render(<ConsoleApp kind="member" pages={MEMBER_PAGES} client={api.client} history={createMemoryHistory('/broadcasts')} signIn={false} staleBundle={false} />);
    expect(await screen.findByText('member /broadcasts')).toBeTruthy();
  });

  it('shows the Log in as banner and ends the session with End', async () => {
    let live = true;
    const posts: string[] = [];
    const signOutClient = {
      methods: async () => [],
      password: async () => 'session' as const,
      totp: async () => undefined,
      signOut: async () => {
        posts.push('sign-out');
        live = false;
      },
    };
    const api = fakeApi([
      (c) =>
        c.path !== '/me'
          ? undefined
          : live
            ? { body: meOf(['overview.read'], { kind: 'member', loginAs: { org: 'Mila Reads', operator: 'Anna Kowalska' } }) }
            : { status: 401, body: { error: { code: 'auth.required', message: 'no' } } },
      preferenceRoutes,
    ]);
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    render(<ConsoleApp kind="member" pages={MEMBER_PAGES} client={api.client} history={createMemoryHistory('/')} signIn={false} signOut={{ client: signOutClient }} staleBundle={false} />);
    const banner = await screen.findByTestId('console-login-as');
    expect(banner.getAttribute('role')).toBe('alert');
    expect(banner.textContent).toContain('You are in the console of Mila Reads as Anna Kowalska, from the operator console. Mila Reads does not see this session.');
    fireEvent.click(within(banner).getByRole('button', { name: 'End' }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(posts).toEqual(['sign-out']);
  });
});
