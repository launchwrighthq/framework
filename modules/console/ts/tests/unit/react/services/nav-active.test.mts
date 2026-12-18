// The active sidebar entry against a route table built the way ConsoleApp builds it: through
// `sectionPages`, so a section tab keeps its section.
import { describe, expect, it } from 'vitest';
import { buildRouteTable, type ConsolePageInput, consolePage, type PageEntry, sectionPages } from '../../../../src/react/index.mts';
import { activeNavItem, crumbTrail, navParentOf, tabParentOf } from '../../../../src/react/services/nav-active.mts';
import { MODULES } from '../../../support/dom.tsx';

function page(meta: ConsolePageInput): PageEntry {
  return { page: { meta: consolePage(meta), default: () => null } };
}

const PAGES: PageEntry[] = [
  page({ path: '/', permission: null, nav: { group: 'overview', label: 'Overview' } }),
  page({ path: '/accounts', permission: null, nav: { group: 'workspace', label: 'Accounts' } }),
  page({ path: '/accounts/archive', permission: null, nav: { group: 'workspace', label: 'Archive' } }),
  page({ path: '/accounts/:id', permission: null }),
  page({ path: '/settings', permission: null, nav: { group: 'admin', label: 'Settings' }, section: 'Settings', tab: { label: 'General' } }),
  page({ path: '/settings/connections', permission: null, title: 'Connections', section: 'Settings', tab: { label: 'Connections' } }),
  page({ path: '/users', permission: null, section: 'Settings', tab: { label: 'Users' } }),
  page({
    path: '/admins',
    permission: null,
    nav: { group: 'admin', label: 'Operators', parent: 'Admins', icon: 'shield', order: 10 },
    navTabs: [{ group: 'admin', label: 'Roles', parent: 'Admins', tab: 'roles', order: 20 }],
  }),
];

const TABLE = buildRouteTable({ pages: sectionPages(PAGES), permissions: [], modules: MODULES, tenant: false });

const labelAt = (pathname: string, search = ''): string | null => activeNavItem({ pathname, search }, TABLE)?.label ?? null;

describe('activeNavItem', () => {
  it('lights the entry of the current page', () => {
    expect(labelAt('/accounts')).toBe('Accounts');
    expect(labelAt('/')).toBe('Overview');
  });

  it('lights the section entry on every tab of the section', () => {
    expect(labelAt('/settings/connections')).toBe('Settings');
    expect(labelAt('/users')).toBe('Settings');
  });

  it('lights the entry of the longest parent path on a detail page', () => {
    expect(labelAt('/accounts/7')).toBe('Accounts');
    expect(labelAt('/accounts/archive/9')).toBe('Archive');
  });

  it('picks the entry whose tab equals the tab query value', () => {
    expect(labelAt('/admins', '?tab=roles')).toBe('Roles');
    expect(labelAt('/admins')).toBe('Operators');
    expect(labelAt('/admins', '?tab=unknown')).toBe('Operators');
  });

  it('lights nothing on a path that no entry covers', () => {
    expect(labelAt('/nowhere')).toBeNull();
    expect(labelAt('/accountsx')).toBeNull();
  });
});

describe('navParentOf', () => {
  it('gives the parent that holds an entry and null for a top entry', () => {
    const roles = activeNavItem({ pathname: '/admins', search: '?tab=roles' }, TABLE);
    expect(navParentOf(TABLE, roles)?.id).toBe('admin:Admins');
    expect(navParentOf(TABLE, activeNavItem({ pathname: '/accounts' }, TABLE))).toBeNull();
  });
});

describe('crumbTrail', () => {
  it('drops empty labels and a label equal to the one before it', () => {
    expect(crumbTrail(['Admin', 'Settings', 'Connections'])).toEqual(['Admin', 'Settings', 'Connections']);
    expect(crumbTrail(['Access', 'Roles', 'Roles'])).toEqual(['Access', 'Roles']);
    expect(crumbTrail(['', '', 'Not found'])).toEqual(['Not found']);
  });
});

describe('tabParentOf', () => {
  const table = buildRouteTable({
    pages: [
      page({ path: '/admins', permission: null, nav: { group: 'g', label: 'Operators', parent: 'admins', order: 10 } }),
      page({ path: '/roles', permission: null, nav: { group: 'g', label: 'Roles', parent: 'admins', order: 20 } }),
      page({ path: '/admins/:id', permission: null }),
      page({ path: '/tenants', permission: null, nav: { group: 'g', label: 'Tenants', parent: 'tenants' } }),
    ],
    permissions: [],
    modules: MODULES,
    tenant: false,
  });
  const at = (pathname: string, route: string): string[] | null => tabParentOf(table, activeNavItem({ pathname }, table), route)?.items.map((i) => i.label) ?? null;

  it('gives the pages of the parent on each of its pages', () => {
    expect([at('/admins', '/admins'), at('/roles', '/roles')]).toEqual([
      ['Operators', 'Roles'],
      ['Operators', 'Roles'],
    ]);
  });

  it('gives no tabs on a detail page and under a parent of one page', () => {
    expect([at('/admins/a1', '/admins/:id'), at('/tenants', '/tenants')]).toEqual([null, null]);
  });
});
