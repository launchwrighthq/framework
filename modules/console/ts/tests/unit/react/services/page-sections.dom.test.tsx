// Section tabs and the optional tab segment: the entries that `sectionPages` gives, and the tab bar
// inside the real shell.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { buildRouteTable, ConsoleApp, type ConsolePageMeta, consolePage, type ConsoleTab, createMemoryHistory, type PageEntry, resolveRoute, useParams } from '../../../../src/react/index.mts';
import { fillPath, sectionPages, sectionTabs, splitOptional } from '../../../../src/react/services/page-sections.tsx';
import { fakeApi, meOf, MODULES, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(cleanup);

function tabbed(path: string, permission: string | null, section: string, tab: ConsoleTab, text: string, nav = false): PageEntry {
  const meta = consolePage({ path, permission, section, tab, ...(nav ? { nav: { group: 'people', label: 'Customers' } } : {}) });
  return { page: { meta, default: () => <p>{text}</p> } };
}

function detail(path: string): PageEntry {
  const meta = consolePage({ path, permission: null });
  return {
    page: {
      meta,
      default: function Detail() {
        const params = useParams();
        return <p>{`group ${params.id ?? ''} tab ${params.tab ?? 'none'}`}</p>;
      },
    },
  };
}

const CUSTOMERS: PageEntry[] = [
  tabbed('/customers/groups', 'groups.read', 'Customers', { label: 'Groups', order: 20 }, 'groups page'),
  tabbed('/customers', null, 'Customers', { label: 'All customers', order: 10 }, 'all customers page', true),
  tabbed('/customers/signups', 'signups.read', 'Customers', { label: 'Signups', order: 30 }, 'signups page'),
];

describe('consolePage sections', () => {
  it('takes an optional last tab segment and refuses one in the middle of the path', () => {
    expect(consolePage({ path: '/customers/groups/:id/:tab?', permission: null }).path).toBe('/customers/groups/:id/:tab?');
    expect(consolePage({ path: '/:tab?', permission: null }).path).toBe('/:tab?');
    expect(() => consolePage({ path: '/customers/:tab?/x', permission: null })).toThrow(/is not valid/);
  });

  it('keeps the section and the tab, and refuses one without the other', () => {
    expect(consolePage({ path: '/a', permission: null, section: 'S', tab: { label: 'A', order: 2 } })).toMatchObject({ section: 'S', tab: { label: 'A', order: 2 } });
    expect(() => consolePage({ path: '/a', permission: null, section: 'S' })).toThrow(/give both "section" and "tab"/);
    expect(() => consolePage({ path: '/a', permission: null, tab: { label: 'A' } })).toThrow(/give both "section" and "tab"/);
    expect(() => consolePage({ path: '/a', permission: null, section: '', tab: { label: 'A' } })).toThrow(/give both "section" and "tab"/);
  });
});

describe('splitOptional', () => {
  it('splits the optional last segment from the path', () => {
    expect(splitOptional('/customers/groups/:id/:tab?')).toEqual({ base: '/customers/groups/:id', segment: 'tab' });
    expect(splitOptional('/:tab?')).toEqual({ base: '/', segment: 'tab' });
    expect(splitOptional('/customers')).toEqual({ base: '/customers', segment: null });
  });
});

describe('fillPath', () => {
  it('puts each known param into the pattern', () => {
    expect(fillPath('/groups/:id/limits', { id: 'g 1' })).toBe('/groups/g%201/limits');
    expect(fillPath('/groups/:id', {})).toBe('/groups/:id');
  });
});

describe('sectionTabs', () => {
  it('orders the tabs of a section by order, then label', () => {
    const bar = sectionTabs(CUSTOMERS).get('Customers') ?? [];
    expect(bar.map((t) => t.path)).toEqual(['/customers', '/customers/groups', '/customers/signups']);
  });

  it('refuses a meta from outside consolePage with a section and no tab', () => {
    const meta: ConsolePageMeta = { ...consolePage({ path: '/x', permission: null }), section: 'X' };
    expect(() => sectionTabs([{ page: { meta, default: () => null } }])).toThrow(/give both "section" and "tab"/);
  });

  it('refuses two tabs on one path in a section', () => {
    expect(() => sectionTabs([CUSTOMERS[0] as PageEntry, CUSTOMERS[0] as PageEntry])).toThrow(/two tabs on \/customers\/groups/);
  });
});

describe('sectionPages', () => {
  it('expands an optional tab segment into two routes and keeps the sidebar entry on the first', () => {
    const meta = consolePage({ path: '/customers/groups/:id/:tab?', permission: null, nav: { group: 'people', label: 'Group' } });
    const entries = sectionPages([{ page: { meta, default: () => null } }]);
    expect(entries.map((e) => [e.page.meta.path, e.page.meta.nav?.label ?? null])).toEqual([
      ['/customers/groups/:id', 'Group'],
      ['/customers/groups/:id/:tab', null],
    ]);
  });

  it('resolves both forms of the optional segment in the route table', () => {
    const table = buildRouteTable({ pages: sectionPages([detail('/customers/groups/:id/:tab?')]), permissions: [], modules: MODULES, tenant: false });
    expect(resolveRoute(table, '/customers/groups/g1')?.params).toEqual({ id: 'g1' });
    expect(resolveRoute(table, '/customers/groups/g1/limits')?.params).toEqual({ id: 'g1', tab: 'limits' });
  });

  it('gives plain entries, so a second call changes nothing', () => {
    const once = sectionPages([...CUSTOMERS, detail('/customers/groups/:id/:tab?')]);
    expect(once.every((e) => e.page.meta.tab === undefined && !e.page.meta.path.endsWith('?'))).toBe(true);
    const twice = sectionPages(once);
    expect(twice.map((e) => e.page)).toEqual(once.map((e) => e.page));
  });

  it('keeps the section of each tab page for the active sidebar entry', () => {
    expect(sectionPages(CUSTOMERS).map((e) => [e.page.meta.path, e.page.meta.section])).toEqual([
      ['/customers/groups', 'Customers'],
      ['/customers', 'Customers'],
      ['/customers/signups', 'Customers'],
    ]);
  });

  it('leaves an entry without section and optional segment unchanged', () => {
    const plain: PageEntry = { page: { meta: consolePage({ path: '/plain', permission: null }), default: () => null } };
    expect(sectionPages([plain])[0]).toBe(plain);
  });
});

async function mount(permissions: string[], path: string, pages: PageEntry[]) {
  const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(permissions) } : undefined), preferenceRoutes]);
  const history = createMemoryHistory(path);
  render(<ConsoleApp pages={pages} client={api.client} history={history} />);
  await screen.findByRole('navigation', { name: 'Console navigation' });
  return { history };
}

describe('section tab bar', () => {
  it('shows the tabs the operator may open and selects the page of the path', async () => {
    await mount(['console.enter', 'groups.read'], '/customers/groups', CUSTOMERS);
    const bar = await screen.findByRole('tablist', { name: 'Customers' });
    expect(within(bar).getAllByRole('tab').map((t) => t.textContent)).toEqual(['All customers', 'Groups']);
    expect(within(bar).getByRole('tab', { name: 'Groups' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('groups page')).toBeTruthy();
  });

  it('goes to the path of a tab on a click', async () => {
    const { history } = await mount(['console.enter', 'groups.read', 'signups.read'], '/customers', CUSTOMERS);
    const bar = await screen.findByRole('tablist', { name: 'Customers' });
    fireEvent.click(within(bar).getByRole('tab', { name: 'Signups' }));
    await waitFor(() => expect(history.location().pathname).toBe('/customers/signups'));
    expect(await screen.findByText('signups page')).toBeTruthy();
  });

  it('opens a detail page with and without its tab segment', async () => {
    const { history } = await mount(['console.enter'], '/customers/groups/g1', [detail('/customers/groups/:id/:tab?')]);
    expect(await screen.findByText('group g1 tab none')).toBeTruthy();
    await history.navigate('/customers/groups/g1/limits');
    expect(await screen.findByText('group g1 tab limits')).toBeTruthy();
  });
});
