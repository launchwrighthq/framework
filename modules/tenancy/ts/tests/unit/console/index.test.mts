// The console endpoints of `tenancy`: custom domains, the platform tenant list and the tenant switcher.
import { AUDIT } from '@launchwrighthq/audit';
import { bootConsoleTest, type ConsoleTest, json, OWNER_USER, SYSTEM, T1, T2 } from '@launchwrighthq/console/testing';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { type DomainView, tenancyConsole, type TenantOptionView, type TenantPageView, type TenantView } from '../../../src/console/index.mts';
import { domains, FakeTenantResolver, TENANT_DOMAINS, TENANT_RESOLVERS, tenancyProvider, tenants, type ResolveInput, type TenantHint } from '../../../src/index.mts';

let t: ConsoleTest;
afterEach(async () => {
  await t.close();
});

const UNKNOWN = '0190f0f0-0000-7000-8000-00000000ffff';
const PLATFORM = { userId: 'u-platform', tenantId: DEFAULT_TENANT_ID };

/** Resolves each call to the tenant of its test user, so the host and the session name one tenant. */
class CallerResolver extends FakeTenantResolver {
  override resolve({ req }: ResolveInput): TenantHint {
    return { by: 'id', id: req.headers.get('x-test-tenant') ?? T1 };
  }
}

const callerProvider = provider({
  name: 'caller',
  requires: ['tenancy'],
  register: (app) => void app.get(TENANT_RESOLVERS).extend('caller', () => new CallerResolver()),
});

function boot(): Promise<ConsoleTest> {
  return bootConsoleTest({
    providers: [tenancyProvider, callerProvider],
    tables: [tenants, domains],
    config: { tenancy: { dns: { default: 'fake' }, resolve: { order: ['caller'] } } },
    extensions: [tenancyConsole],
    seed: async (app) => {
      await app.get(DB).insert(tenants).values([
        { id: T1, slug: 't1', name: 'Tenant One' },
        { id: T2, slug: 't2', name: 'Tenant Two' },
      ]);
    },
  });
}

async function bodyCode(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

async function auditActions(): Promise<string[]> {
  return (await t.app.get(AUDIT).query({ tenantId: T1, limit: 50 })).rows.map((r) => r.action);
}

describe('tenancyConsole routes', () => {
  it('has each route id with its method and path, and /tenants/mine before /tenants/:id', async () => {
    t = await boot();
    const table = t.routes.routes.map((r) => ({ id: r.id, method: r.method, path: r.path }));
    expect(table.filter((r) => r.id?.startsWith('console.tenancy.'))).toEqual([
      { id: 'console.tenancy.domains.list', method: 'GET', path: '/v1/console/domains' },
      { id: 'console.tenancy.domains.add', method: 'POST', path: '/v1/console/domains' },
      { id: 'console.tenancy.domains.verify', method: 'POST', path: '/v1/console/domains/:id/verify' },
      { id: 'console.tenancy.domains.remove', method: 'POST', path: '/v1/console/domains/:id/remove' },
      { id: 'console.tenancy.tenants.list', method: 'GET', path: '/v1/console/tenants' },
      { id: 'console.tenancy.tenants.mine', method: 'GET', path: '/v1/console/tenants/mine' },
      { id: 'console.tenancy.tenants.get', method: 'GET', path: '/v1/console/tenants/:id' },
      { id: 'console.tenancy.tenants.create', method: 'POST', path: '/v1/console/tenants' },
      { id: 'console.tenancy.tenants.update', method: 'POST', path: '/v1/console/tenants/:id' },
    ]);
  });
});

describe('tenancy extension', () => {
  it('lists, adds and removes the custom domains of the tenant', async () => {
    t = await boot();
    const added = await t.call(OWNER_USER, '/v1/console/domains', json('POST', { hostname: 'Shop.Acme.org' }));
    expect(added.status).toBe(200);
    const domain = (await added.json()) as DomainView;
    expect(domain).toMatchObject({ hostname: 'shop.acme.org', state: 'pending', record: { type: 'TXT', name: '_lw-verify.shop.acme.org' } });
    const list = (await (await t.call(OWNER_USER, '/v1/console/domains')).json()) as DomainView[];
    expect(list.map((d) => d.id)).toEqual([domain.id]);
    expect((await t.call(OWNER_USER, '/v1/console/domains', json('POST', { hostname: 'shop.acme.org' }))).status).toBe(409);
    const check = await t.call(OWNER_USER, `/v1/console/domains/${domain.id}/verify`, json('POST', {}));
    expect(((await check.json()) as { outcome: string }).outcome).toBe('pending');
    expect((await t.call(OWNER_USER, `/v1/console/domains/${domain.id}/remove`, json('POST', {}))).status).toBe(200);
    expect(await (await t.call(OWNER_USER, '/v1/console/domains')).json()).toEqual([]);
    expect((await t.call('u-viewer', '/v1/console/domains')).status).toBe(403);
  });
});

describe('domain endpoints', () => {
  it('answer an operator with tenancy.domains, refuse one without it, and refuse a call without an actor', async () => {
    t = await boot();
    expect((await t.call(null, '/v1/console/domains')).status).toBe(401);
    expect((await t.call('u-ops', '/v1/console/domains')).status).toBe(403);
    expect((await t.call('u-ops', '/v1/console/domains', json('POST', { hostname: 'a.example.org' }))).status).toBe(403);
    expect((await t.call('u-ops', `/v1/console/domains/${UNKNOWN}/verify`, json('POST', {}))).status).toBe(403);
    expect((await t.call('u-ops', `/v1/console/domains/${UNKNOWN}/remove`, json('POST', {}))).status).toBe(403);
    await t.grant('u-ops', ['tenancy.domains']);
    expect((await t.call('u-ops', '/v1/console/domains')).status).toBe(200);
    expect((await t.call('u-ops', '/v1/console/domains', json('POST', { hostname: 'a.example.org' }))).status).toBe(200);
  });

  it('list only the domains of the tenant of the actor', async () => {
    t = await boot();
    await t.app.get(TENANT_DOMAINS).add({ ...SYSTEM, tenantId: T2 }, T2, 'shop.two.org');
    await t.call(OWNER_USER, '/v1/console/domains', json('POST', { hostname: 'shop.one.org' }));
    const one = (await (await t.call(OWNER_USER, '/v1/console/domains')).json()) as DomainView[];
    expect(one.map((d) => d.hostname)).toEqual(['shop.one.org']);
    const two = (await (await t.call({ userId: OWNER_USER, tenantId: T2 }, '/v1/console/domains')).json()) as DomainView[];
    expect(two.map((d) => d.hostname)).toEqual(['shop.two.org']);
  });

  it('write the audit rows of add, verify and remove, and answer a refusal with the module code', async () => {
    t = await boot();
    const added = (await (await t.call(OWNER_USER, '/v1/console/domains', json('POST', { hostname: 'shop.one.org' }))).json()) as DomainView;
    await t.call(OWNER_USER, `/v1/console/domains/${added.id}/verify`, json('POST', {}));
    await t.call(OWNER_USER, `/v1/console/domains/${added.id}/remove`, json('POST', {}));
    expect(await auditActions()).toEqual(expect.arrayContaining(['tenancy.domains.add', 'tenancy.domains.verify', 'tenancy.domains.remove']));
    const bad = await t.call(OWNER_USER, '/v1/console/domains', json('POST', { hostname: 'localhost' }));
    expect(bad.status).toBe(400);
    expect(await bodyCode(bad)).toBe('tenancy.domain.invalid');
  });
});

describe('tenant endpoints', () => {
  it('page the tenants with a filter for a platform operator, and refuse an operator without the leaf', async () => {
    t = await boot();
    expect((await t.call(null, '/v1/console/tenants')).status).toBe(401);
    expect((await t.call(PLATFORM, '/v1/console/tenants')).status).toBe(403);
    await t.grant(PLATFORM.userId, ['tenancy.read'], DEFAULT_TENANT_ID);
    const all = (await (await t.call(PLATFORM, '/v1/console/tenants?pageSize=2')).json()) as TenantPageView;
    expect(all.total).toBe(3);
    expect(all.rows).toHaveLength(2);
    const two = (await (await t.call(PLATFORM, '/v1/console/tenants?q=two')).json()) as TenantPageView;
    expect(two).toEqual({ total: 1, rows: [expect.objectContaining({ id: T2, slug: 't2', name: 'Tenant Two', status: 'active' })] });
    expect((await t.call(PLATFORM, '/v1/console/tenants?pageSize=201')).status).toBe(400);
  });

  it('refuse a tenant admin: the leaf counts only in the default tenant', async () => {
    t = await boot();
    await t.grant('u-admin', ['tenancy.read', 'tenancy.write']);
    const list = await t.call('u-admin', '/v1/console/tenants');
    expect(list.status).toBe(403);
    expect(await bodyCode(list)).toBe('tenancy.denied');
    expect((await t.call('u-admin', `/v1/console/tenants/${T1}`)).status).toBe(403);
    expect((await t.call('u-admin', '/v1/console/tenants', json('POST', { slug: 'x', name: 'X' }))).status).toBe(403);
    expect((await t.call('u-admin', `/v1/console/tenants/${T1}`, json('POST', { name: 'X' }))).status).toBe(403);
  });

  it('read one tenant, and answer 404 for a missing one', async () => {
    t = await boot();
    expect((await t.call(PLATFORM, `/v1/console/tenants/${T1}`)).status).toBe(403);
    await t.grant(PLATFORM.userId, ['tenancy.read'], DEFAULT_TENANT_ID);
    expect(await (await t.call(PLATFORM, `/v1/console/tenants/${T1}`)).json()).toMatchObject({ id: T1, slug: 't1', name: 'Tenant One' });
    const missing = await t.call(PLATFORM, `/v1/console/tenants/${UNKNOWN}`);
    expect(missing.status).toBe(404);
    expect(await bodyCode(missing)).toBe('tenancy.tenant.not-found');
  });

  it('create and update a tenant with audit rows, and answer a refusal with the module code', async () => {
    t = await boot();
    expect((await t.call(PLATFORM, '/v1/console/tenants', json('POST', { slug: 'acme', name: 'Acme' }))).status).toBe(403);
    await t.grant(PLATFORM.userId, ['tenancy.write'], DEFAULT_TENANT_ID);
    expect((await t.call(PLATFORM, '/v1/console/tenants', json('POST', { slug: 'beta', name: 'Beta' }))).status).toBe(200);
    const created = await t.call(OWNER_USER, '/v1/console/tenants', json('POST', { slug: 'Acme', name: ' Acme ' }));
    expect(created.status).toBe(200);
    const acme = (await created.json()) as TenantView;
    expect(acme).toMatchObject({ slug: 'acme', name: 'Acme', status: 'active' });
    const taken = await t.call(OWNER_USER, '/v1/console/tenants', json('POST', { slug: 'acme', name: 'Again' }));
    expect(taken.status).toBe(409);
    expect(await bodyCode(taken)).toBe('tenancy.tenant.exists');
    const badSlug = await t.call(OWNER_USER, '/v1/console/tenants', json('POST', { slug: 'not a slug', name: 'X' }));
    expect(badSlug.status).toBe(400);
    expect(await bodyCode(badSlug)).toBe('tenancy.tenant.slug');
    const updated = await t.call(OWNER_USER, `/v1/console/tenants/${acme.id}`, json('POST', { name: 'Acme Two', status: 'suspended' }));
    expect(await updated.json()).toMatchObject({ id: acme.id, slug: 'acme', name: 'Acme Two', status: 'suspended' });
    expect((await t.app.get(DB).select().from(tenants)).find((r) => r.id === acme.id)).toMatchObject({ name: 'Acme Two', status: 'suspended' });
    const reserved = await t.call(OWNER_USER, `/v1/console/tenants/${DEFAULT_TENANT_ID}`, json('POST', { status: 'suspended' }));
    expect(reserved.status).toBe(400);
    expect(await bodyCode(reserved)).toBe('tenancy.tenant.default');
    const rows = (await t.app.get(AUDIT).query({ tenantId: T1, limit: 50 })).rows;
    expect(rows.filter((r) => r.entityId === acme.id).map((r) => r.action)).toEqual(expect.arrayContaining(['tenancy.tenants.create', 'tenancy.tenants.update']));
  });
});

describe('the tenant switcher', () => {
  it('lists the active tenants where the operator holds a role, and needs console.enter', async () => {
    t = await boot();
    expect((await t.call(null, '/v1/console/tenants/mine')).status).toBe(401);
    expect((await t.call('u-member', '/v1/console/tenants/mine')).status).toBe(403);
    await t.grant('u-member', ['console.enter']);
    const mine = await t.call('u-member', '/v1/console/tenants/mine');
    expect(mine.status).toBe(200);
    expect((await mine.json()) as TenantOptionView[]).toEqual([{ id: T1, name: 'Tenant One', slug: 't1' }]);
    await t.grant('u-member', ['console.enter'], T2);
    const both = (await (await t.call('u-member', '/v1/console/tenants/mine')).json()) as TenantOptionView[];
    expect(both.map((x) => x.id)).toEqual([T1, T2]);
    const owner = (await (await t.call(OWNER_USER, '/v1/console/tenants/mine')).json()) as TenantOptionView[];
    expect(owner.map((x) => x.slug)).toEqual(['default', 't1', 't2']);
  });
});
