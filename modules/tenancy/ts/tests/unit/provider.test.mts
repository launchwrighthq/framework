import { asTenant, col, currentTenant, DB, dbProvider, DEFAULT_TENANT_ID, runInTenantFrame, scopedQuery, table, TENANT_SCOPE } from '@launchwrighthq/db';
import { HTTP_MIDDLEWARE, httpProvider, type Middleware } from '@launchwrighthq/http';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, BootError, createApp, provider } from '@launchwrighthq/kernel';
import { type Actor, PERMISSIONS, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BRANDS,
  CURRENT_TENANT,
  domains,
  FakeDnsLookup,
  TENANCY_DNS,
  type TenantContext,
  TENANT_DOMAINS,
  TENANT_RESOLVERS,
  TENANTS,
  tenancyProvider,
  tenantMiddleware,
  tenants,
} from '../../src/index.mts';
import { BAD_BRANDS, GOOD_BRANDS } from '../support/brands.mts';

const SYSTEM: Actor = { userId: 'system', tenantId: DEFAULT_TENANT_ID, via: 'system' };

/** Creates the tables before tenancy boots, as `lw db migrate` does in a project. */
const tablesProvider = provider({
  name: 'tables',
  requires: ['db'],
  register: () => undefined,
  async boot(app) {
    await createTables(app.get(DB), [tenants, domains, roles, rolePermissions, userRoles]);
  },
});

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

async function boot(tenancy: Record<string, unknown> = {}, withTables = true, db: Record<string, unknown> = {}): Promise<App> {
  const app = createApp({
    providers: [dbProvider, ...(withTables ? [tablesProvider] : []), rbacProvider, tenancyProvider],
    config: { db: { driver: 'pglite', ...db }, tenancy },
    env: 'test',
  });
  apps.push(app);
  await app.boot();
  return app;
}

async function failure(p: Promise<unknown>): Promise<BootError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

/** Runs a tenant middleware in a new tenant frame, as `http` does for each request. */
function inFrame<C>(ctx: C, next: () => Promise<Response>, mw = tenantMiddleware() as unknown as (ctx: C, next: () => Promise<Response>) => Promise<Response>): Promise<Response> {
  return runInTenantFrame(() => mw(ctx, next));
}

/** Runs the middleware for one request in a new request scope. `seen` gets the tenant that `next` sees. */
async function request(app: App, url: string, opts: { headers?: Record<string, string>; trusted?: boolean } = {}) {
  const scope = app.createScope();
  const ctx: TenantContext = { req: new Request(url, { headers: opts.headers ?? {} }), container: scope, ...(opts.trusted ? { trusted: true } : {}) };
  let seen: { tenantId: string; slug: string; hostnames: string[] } | undefined;
  const res = await inFrame(ctx, async () => {
    const scopeOf = scope.get(TENANT_SCOPE);
    const rows = await scopedQuery(app.get(DB), domains, scopeOf).select();
    seen = { tenantId: scopeOf.tenantId, slug: scope.get(CURRENT_TENANT).slug, hostnames: rows.map((r) => r.hostname).sort() };
    expect([ctx.tenant?.id, currentTenant()]).toEqual([scopeOf.tenantId, scopeOf.tenantId]);
    return new Response('ok');
  });
  await scope.dispose();
  return { status: res.status, body: res.status === 200 ? await res.text() : await res.json(), seen };
}

describe('tenancyProvider', () => {
  it('registers the tenancy leaves, seeds the default tenant and resolves every request to it by default', async () => {
    const app = await boot();
    expect(app.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['tenancy.read', 'tenancy.write', 'tenancy.domains']));
    expect(await app.get(TENANTS).get(DEFAULT_TENANT_ID)).toMatchObject({ slug: 'default', status: 'active' });
    expect(app.get(TENANT_RESOLVERS).order).toEqual(['single']);
    expect(app.bindings().find((b) => b.token === 'tenancy.tenants')).toMatchObject({ boundBy: 'tenancy', lifetime: 'singleton' });
    const r = await request(app, 'https://anything.test/');
    expect(r).toMatchObject({ status: 200, seen: { tenantId: DEFAULT_TENANT_ID, slug: 'default' } });
  });

  it('resolves host subdomains and verified custom domains, binds the tenant scope, and never falls through for an unknown tenant', async () => {
    const app = await boot({
      resolve: { order: ['host', 'single'], drivers: { host: { baseDomains: ['example.com'] } } },
      dns: { default: 'fake' },
    });
    const acme = await app.get(TENANTS).create(SYSTEM, { slug: 'acme', name: 'Acme' });
    const beta = await app.get(TENANTS).create(SYSTEM, { slug: 'beta', name: 'Beta' });
    const svc = app.get(TENANT_DOMAINS);
    const shop = await svc.add(SYSTEM, acme.id, 'shop.acme.org');
    await svc.add(SYSTEM, beta.id, 'shop.beta.org');

    expect(await request(app, 'https://acme.example.com/')).toMatchObject({ status: 200, seen: { tenantId: acme.id, hostnames: ['shop.acme.org'] } });
    expect(await request(app, 'https://beta.example.com/')).toMatchObject({ status: 200, seen: { tenantId: beta.id, hostnames: ['shop.beta.org'] } });
    expect(await request(app, 'https://example.com/')).toMatchObject({ status: 200, seen: { tenantId: DEFAULT_TENANT_ID, hostnames: [] } });
    expect(await request(app, 'https://nobody.example.com/')).toEqual({ status: 404, body: { error: 'tenant_not_found' }, seen: undefined });

    // A custom domain resolves only once it is verified; the check clears the cache.
    expect((await request(app, 'https://shop.acme.org/')).status).toBe(404);
    (app.get(TENANCY_DNS).driver() as FakeDnsLookup).set(shop.record.name, [shop.record.value]);
    expect((await svc.check(shop.domain.id)).outcome).toBe('verified');
    expect(await request(app, 'https://shop.acme.org/')).toMatchObject({ status: 200, seen: { tenantId: acme.id } });

    // A suspended tenant is refused at once, though its row was in the cache.
    await app.get(TENANTS).setStatus(SYSTEM, acme.id, 'suspended');
    expect(await request(app, 'https://acme.example.com/')).toEqual({ status: 403, body: { error: 'tenant_suspended' }, seen: undefined });
  });

  it('refuses the base domains of the host resolver as custom domains', async () => {
    const app = await boot({ resolve: { order: ['host'], drivers: { host: { baseDomains: ['example.com'] } } }, domains: { reserved: ['example.net'] } });
    await expect(app.get(TENANT_DOMAINS).add(SYSTEM, DEFAULT_TENANT_ID, 'x.example.com')).rejects.toMatchObject({ code: 'tenancy.domain.reserved' });
    await expect(app.get(TENANT_DOMAINS).add(SYSTEM, DEFAULT_TENANT_ID, 'example.net')).rejects.toMatchObject({ code: 'tenancy.domain.reserved' });
  });

  it('resolves the tenant from ctx.host, the trusted forwarded host of http', async () => {
    const app = await boot({ resolve: { order: ['host', 'single'], drivers: { host: { baseDomains: ['example.com'] } } } });
    const acme = await app.get(TENANTS).create(SYSTEM, { slug: 'acme', name: 'Acme' });
    const scope = app.createScope();
    const ctx: TenantContext = { req: new Request('http://origin.internal/'), container: scope, host: 'acme.example.com' };
    await inFrame(ctx, async () => new Response('ok'));
    await scope.dispose();
    expect(ctx.tenant?.id).toBe(acme.id);
  });

  it('reads X-Tenant only from a trusted caller', async () => {
    const app = await boot({ resolve: { order: ['header', 'single'] } });
    const acme = await app.get(TENANTS).create(SYSTEM, { slug: 'acme', name: 'Acme' });
    expect(await request(app, 'https://api.test/', { headers: { 'x-tenant': 'acme' } })).toMatchObject({ seen: { tenantId: DEFAULT_TENANT_ID } });
    expect(await request(app, 'https://api.test/', { headers: { 'x-tenant': 'acme' }, trusted: true })).toMatchObject({ seen: { tenantId: acme.id } });
    expect(await request(app, 'https://api.test/', { headers: { 'x-tenant': acme.id }, trusted: true })).toMatchObject({ seen: { slug: 'acme' } });
  });

  it('throws db.tenant.rebound when the request already runs in another tenant', async () => {
    const app = await boot();
    const scope = app.createScope();
    const ctx: TenantContext = { req: new Request('https://anything.test/'), container: scope };
    const run = asTenant('0190f0f0-0000-7000-8000-00000000000a', () => tenantMiddleware()(ctx, async () => new Response('ok')));
    await expect(run).rejects.toMatchObject({ code: 'db.tenant.rebound' });
    await scope.dispose();
    expect(ctx.tenant).toBeUndefined();
  });

  it('uses the trust function of the middleware options', async () => {
    const app = await boot({ resolve: { order: ['header', 'single'] } });
    await app.get(TENANTS).create(SYSTEM, { slug: 'acme', name: 'Acme' });
    const scope = app.createScope();
    const ctx = { req: new Request('https://api.test/', { headers: { 'x-tenant': 'acme', 'x-internal': '1' } }), container: scope };
    const mw = tenantMiddleware<typeof ctx & TenantContext>({ trust: (c) => c.req.headers.get('x-internal') === '1' });
    await inFrame(ctx, async () => new Response('ok'), mw);
    expect(scope.get(CURRENT_TENANT).slug).toBe('acme');
  });

  it('resolves /t/<slug> with the path resolver, and gives 404 when no resolver names a tenant', async () => {
    const app = await boot({ resolve: { order: ['path'] } });
    await app.get(TENANTS).create(SYSTEM, { slug: 'acme', name: 'Acme' });
    expect(await request(app, 'https://x.test/t/acme/orders')).toMatchObject({ status: 200, seen: { slug: 'acme' } });
    expect(await request(app, 'https://x.test/orders')).toMatchObject({ status: 404, body: { error: 'tenant_not_found' } });
  });

  it('loads every brand at boot when brands is on', async () => {
    const app = await boot({ brands: { dir: GOOD_BRANDS } });
    expect((await app.get(BRANDS).load('acme')).brand.title).toBe('Acme Notes');
  });
});

describe('tenancyProvider with http', () => {
  it('mounts the tenant middleware first in HTTP_MIDDLEWARE, before the middleware of earlier providers', async () => {
    const own: Middleware = async (_ctx, next) => next();
    const earlier = provider({ name: 'earlier', requires: ['http'], register: (app) => void app.instance(HTTP_MIDDLEWARE, [own]) });
    const app = createApp({
      providers: [dbProvider, tablesProvider, rbacProvider, httpProvider, earlier, tenancyProvider],
      config: { db: { driver: 'pglite' }, tenancy: {} },
      env: 'test',
    });
    apps.push(app);
    await app.boot();
    const chain = app.get(HTTP_MIDDLEWARE);
    expect(chain).toHaveLength(2);
    expect(chain[1]).toBe(own);
    const scope = app.createScope();
    const ctx = { req: new Request('https://anything.test/'), container: scope } as unknown as Parameters<Middleware>[0];
    const next = async () => {
      expect(scope.get(TENANT_SCOPE).tenantId).toBe(DEFAULT_TENANT_ID);
      return new Response('ok');
    };
    const res = await inFrame(ctx, next, chain[0]);
    await scope.dispose();
    expect(res.status).toBe(200);
  });

  it('binds no HTTP_MIDDLEWARE without the http provider', async () => {
    const app = await boot();
    expect(app.has(HTTP_MIDDLEWARE)).toBe(false);
  });
});

describe('tenancyProvider boot failures', () => {
  it('names the key of a bad resolver config', async () => {
    const err = await failure(boot({ resolve: { order: ['host'], drivers: { host: { baseDomains: ['localhost'] } } } }));
    expect(err.context).toMatchObject({ key: 'tenancy.resolve.drivers.host.baseDomains.0', envFile: '.env.test' });
  });

  it('names the key of an unknown resolver and an unknown DNS driver', async () => {
    expect((await failure(boot({ resolve: { order: ['single', 'nope'] } }))).context).toMatchObject({ key: 'tenancy.resolve.drivers.nope' });
    expect((await failure(boot({ dns: { default: 'nope' } }))).context).toMatchObject({ key: 'tenancy.dns.default' });
  });

  it('names the key of an empty resolver order at createApp', () => {
    const create = () => createApp({ providers: [dbProvider, rbacProvider, tenancyProvider], config: { db: { driver: 'pglite' }, tenancy: { resolve: { order: [] } } } });
    expect(create).toThrow(BootError);
    expect(create).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'tenancy.resolve.order' }) }));
  });

  it('fails with tenancy.seed when the tables do not exist, and boots without the seed', async () => {
    const err = await failure(boot({}, false));
    expect(err).toMatchObject({ code: 'tenancy.seed', context: { key: 'tenancy.seedDefault', module: 'tenancy' } });
    expect(err.message).toContain('lw db migrate');
    await boot({ seedDefault: false }, false);
  });

  it('names the brand folder key and the file of a bad brand.json', async () => {
    const err = await failure(boot({ brands: { dir: BAD_BRANDS } }));
    expect(err).toMatchObject({ code: 'tenancy.brand.invalid', context: { key: 'tenancy.brands.dir', module: 'tenancy' } });
    expect(err.context.file).toContain('acme/brand.json');
    expect(err.message).toContain('colors.seed');
  });

  // One test, because a table() call stays in the table list of the process.
  it('refuses db.defaultTenant once the process has a tenant table, and names the key', async () => {
    await boot({}, true, { defaultTenant: true });
    table('app', 'orders', { id: col.id() }, { tenant: true });
    const err = await failure(boot({}, true, { defaultTenant: true }));
    expect(err).toMatchObject({ code: 'tenancy.db.defaultTenant', context: { key: 'db.defaultTenant', module: 'tenancy', tables: ['app.orders'] } });
    expect(err.message).toContain('key "db.defaultTenant"');
    await boot();
  });

  it('fails at createApp without the rbac module', () => {
    expect(() => createApp({ providers: [dbProvider, tenancyProvider], config: { db: { driver: 'pglite' } } })).toThrow(
      expect.objectContaining({ code: 'kernel.provider.missing' }),
    );
  });
});
