import { describe, expect, it } from 'vitest';
import { buildRouteTable, type ConsolePageInput, consolePage, type PageEntry } from '../../../../src/react/index.mts';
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
