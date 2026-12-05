// Each generic console page of an installed module is in the route table and the sidebar for
// an operator who holds its leaf, and absent for one who does not. The leaves and the modules come
// from the real `GET /v1/console/me` of the booted playground.
import { buildRouteTable, type PageEntry } from '@launchwrighthq/console/react';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { consolePages } from '../../apps/console/src/console.tsx';
import { type Booted, bootPlayground, request, signedIn } from '../support/playground.mts';

interface Me {
  permissions: string[];
  modules: string[];
}

let booted: Booted;
let pages: PageEntry[];
beforeAll(async () => {
  booted = await bootPlayground();
  pages = await consolePages();
});
afterAll(async () => booted?.app.shutdown());

async function meOf(leaves: string[]): Promise<Me> {
  const { cookie } = await signedIn(booted.app, leaves);
  const res = await request(booted.hono, '/v1/console/me', { headers: { cookie } });
  expect(res.status).toBe(200);
  return (await res.json()) as Me;
}

describe('console permission gating', () => {
  it('shows every page of an installed module to the holder of its leaf, and hides it from an operator without it', async () => {
    const leaves = [...new Set(pages.map((p) => p.page.meta.permission).filter((p): p is string => p !== null))];
    // The holder gets every page leaf that a module registered. A page whose leaf no module registers
    // yet (its module has no provider leaf) must then be absent for both operators.
    const known = new Set(booted.app.get(PERMISSIONS).all());
    const full = await meOf(['console.enter', ...leaves.filter((l) => known.has(l))]);
    const bare = await meOf(['console.enter']);
    expect(full.modules).toEqual(expect.arrayContaining(['auth', 'rbac', 'audit', 'api', 'approvals', 'tenancy', 'config', 'analytics', 'webhooks', 'payments', 'telegram']));

    const fullTable = buildRouteTable({ pages, permissions: full.permissions, modules: full.modules, tenant: false });
    const bareTable = buildRouteTable({ pages, permissions: bare.permissions, modules: bare.modules, tenant: false });
    const fullPaths = new Set(fullTable.routes.map((r) => r.path));
    const barePaths = new Set(bareTable.routes.map((r) => r.path));
    const bareNav = new Set(bareTable.nav.flatMap((g) => g.items.map((i) => i.path)));

    type Row = { path: string; permission: string | null; full: boolean; bare: boolean; sidebar: boolean };
    const rows: Row[] = [];
    const expected: Row[] = [];
    for (const entry of pages) {
      const { path, permission, scope } = entry.page.meta;
      if (entry.module !== undefined && !full.modules.includes(entry.module)) continue;
      if (scope === 'tenant') continue;
      const row = { path, permission, full: fullPaths.has(path), bare: barePaths.has(path), sidebar: bareNav.has(path) };
      rows.push(row);
      // The holder of the permission gets the route; without it, the route and the sidebar entry are gone.
      const held = permission === null || full.permissions.includes(permission);
      expected.push(permission === null ? { ...row, full: held } : { ...row, full: held, bare: false, sidebar: false });
    }
    expect(rows).toEqual(expected);
    expect(rows.length).toBeGreaterThanOrEqual(12);
    expect(fullPaths.has('/notes')).toBe(true);
    expect(barePaths.has('/notes')).toBe(false);
  });
});
