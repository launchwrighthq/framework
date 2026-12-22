// The isolation check of the tenancy module on the project: two tenants with equal unique values,
// each table with `tenant: true`, and every GET route as an operator of tenant A.
import { registeredTables } from '@launchwrighthq/db';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { tenantIsolation, type TenantIsolationResult } from '@launchwrighthq/tenancy/testing';
import '@playground/db/schema/credits';
import '@playground/db/schema/notes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playgroundTables } from '../../apps/api/src/main.mts';
import { type Booted, bootPlayground, signedIn } from '../support/playground.mts';

let booted: Booted;
let result: TenantIsolationResult;
beforeAll(async () => {
  booted = await bootPlayground();
  const { app } = booted;
  result = await tenantIsolation({
    app,
    tables: registeredTables(),
    routes: playgroundTables(app),
    headers: async (tenant) => ({ cookie: (await signedIn(app, app.get(PERMISSIONS).all(), tenant.id)).cookie }),
  });
});
afterAll(async () => booted?.app.shutdown());

describe('tenant isolation of the playground', () => {
  it('holds in every project table with a tenant', () => {
    expect([...result.tables].sort()).toEqual(['app.credit_grants', 'app.notes']);
  });

  it('holds in the GET routes, which answer the operator of tenant A', () => {
    const statusOf = (path: string) => result.calls.find((c) => c.path === path)?.status;
    expect([statusOf('/v1/notes'), statusOf('/v2/notes'), statusOf('/v1/console/notes')]).toEqual([200, 200, 200]);
  });

  it('gets an answer from every GET route', () => {
    expect(result.calls.filter((c) => c.status === null || c.status >= 500)).toEqual([]);
  });
});
