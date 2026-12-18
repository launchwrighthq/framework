import { describe, expect, it } from 'vitest';
import { buildRouteTable, type ConsolePageInput, consolePage, landingPath, type PageEntry, topEntry } from '../../../../src/react/index.mts';
import { MODULES } from '../../../support/dom.tsx';

function page(meta: ConsolePageInput): PageEntry {
  return { page: { meta: consolePage(meta), default: () => null } };
}

describe('buildRouteTable sidebar parents', () => {
  it('folds the entries of one parent into one line at the place of its first entry', () => {
    const table = buildRouteTable({
      pages: [
        page({ path: '/machines', permission: null, nav: { group: 'infra', label: 'Machines', order: 10 } }),
        page({ path: '/network/gateways', permission: null, nav: { group: 'infra', label: 'Gateways', parent: 'Network', order: 30 } }),
        page({ path: '/network/proxies', permission: null, nav: { group: 'infra', label: 'Proxies', parent: 'Network', icon: 'globe', order: 20 } }),
        page({ path: '/compute', permission: null, nav: { group: 'infra', label: 'Compute', order: 40 } }),
      ],
      permissions: [],
      modules: MODULES,
      tenant: false,
    });
    const lines = table.nav[0]?.entries.map((e) => ('item' in e ? e.item.label : `${e.parent.label}: ${e.parent.items.map((i) => i.label).join(', ')}`));
    expect(lines).toEqual(['Machines', 'Network: Proxies, Gateways', 'Compute']);
    const parent = table.nav[0]?.entries[1];
    expect(parent !== undefined && 'parent' in parent ? [parent.parent.id, parent.parent.icon] : null).toEqual(['infra:Network', 'globe']);
    expect(table.nav[0]?.items.map((i) => i.label)).toEqual(['Machines', 'Proxies', 'Gateways', 'Compute']);
  });

  it('links a navTabs entry to its page with the tab query value', () => {
    const table = buildRouteTable({
      pages: [page({ path: '/admins', permission: null, nav: { group: 'admin', label: 'Operators' }, navTabs: [{ group: 'admin', label: 'Roles', tab: 'roles & more' }] })],
      permissions: [],
      modules: MODULES,
      tenant: false,
    });
    expect(table.nav[0]?.items.map((i) => i.href)).toEqual(['/admins', '/admins?tab=roles%20%26%20more']);
  });
});

describe('buildRouteTable top entries', () => {
  it('takes the label, the icon, the group and the place of a known top entry', () => {
    const table = buildRouteTable({
      pages: [
        page({ path: '/', permission: null, nav: { group: 'overview', label: 'Board', icon: 'gauge', order: 50 } }),
        page({ path: '/roles', permission: null, nav: { group: 'access', label: 'Roles', parent: 'admins', order: 20 } }),
        page({ path: '/admins', permission: null, nav: { group: 'access', label: 'Operators', parent: 'admins', order: 10 } }),
      ],
      permissions: [],
      modules: MODULES,
      tenant: false,
    });
    const admins = topEntry('admins');
    expect(table.nav.map((g) => g.group)).toEqual(['overview', admins?.group]);
    const line = table.nav[1]?.entries[0];
    const parent = line !== undefined && 'parent' in line ? line.parent : null;
    expect([parent?.label, parent?.icon, parent?.href, parent?.items.map((i) => i.label)]).toEqual([admins?.label, admins?.icon, '/admins', ['Operators', 'Roles']]);
  });
});

describe('buildRouteTable console kinds', () => {
  const pages = [
    page({ path: '/', permission: 'overview.read', kinds: ['member'], nav: { group: 'overview', label: 'Overview' } }),
    page({ path: '/links', permission: 'links.read', kinds: ['member'], nav: { group: 'grow', label: 'Links' } }),
    page({ path: '/broadcasts', permission: 'broadcasts.read', kinds: ['member'], feature: 'broadcasts', nav: { group: 'audience', label: 'Broadcasts' } }),
    page({ path: '/members', permission: 'members.read', kinds: ['member', 'operator'], nav: { group: 'setup', label: 'Members' } }),
    page({ path: '/roles', permission: 'members.read', nav: { group: 'access', label: 'Roles' } }),
  ];
  const all = ['overview.read', 'links.read', 'broadcasts.read', 'members.read'];

  it('mounts only the pages whose kinds list the console kind', () => {
    const member = buildRouteTable({ pages, permissions: all, modules: MODULES, tenant: false, kind: 'member', features: ['broadcasts'] });
    expect(member.routes.map((r) => r.path)).toEqual(['/', '/links', '/broadcasts', '/members']);
    const operator = buildRouteTable({ pages, permissions: all, modules: MODULES, tenant: false });
    expect(operator.routes.map((r) => r.path)).toEqual(['/members', '/roles']);
  });

  it('leaves out a page whose feature switch is off', () => {
    const table = buildRouteTable({ pages, permissions: all, modules: MODULES, tenant: false, kind: 'member', features: [] });
    expect(table.routes.map((r) => r.path)).toEqual(['/', '/links', '/members']);
  });

  it('orders the sidebar groups of the kind', () => {
    const table = buildRouteTable({ pages, permissions: all, modules: MODULES, tenant: false, kind: 'member', features: ['broadcasts'], groupOrder: ['overview', 'grow', 'audience', 'money', 'setup'] });
    expect(table.nav.map((g) => g.group)).toEqual(['overview', 'grow', 'audience', 'setup']);
  });

  it('lands a member without the overview leaf on the first page they hold', () => {
    const held = buildRouteTable({ pages, permissions: ['members.read'], modules: MODULES, tenant: false, kind: 'member', groupOrder: ['overview', 'grow', 'setup'] });
    expect(landingPath(held)).toBe('/members');
    expect(landingPath(buildRouteTable({ pages, permissions: all, modules: MODULES, tenant: false, kind: 'member' }))).toBeNull();
    expect(landingPath(buildRouteTable({ pages, permissions: [], modules: MODULES, tenant: false, kind: 'member' }))).toBeNull();
  });
});
