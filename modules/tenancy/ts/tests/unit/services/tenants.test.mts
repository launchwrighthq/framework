import { eq, sql } from 'drizzle-orm';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { Outbox, outboxEvents } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultTenantSql, seedDefaultTenant, tenantCreated, TenantService, tenancyConfig, tenants } from '../../../src/index.mts';
import { SYSTEM, type TestWorld, world } from '../../support/world.mts';

let w: TestWorld;
let service: TenantService;
let changes: ReturnType<typeof vi.fn<() => void>>;

beforeEach(async () => {
  w = await world();
  changes = vi.fn<() => void>();
  service = new TenantService(w.db, w.rbac, changes);
});

afterEach(async () => {
  await w.db.close();
});

describe('the default tenant', () => {
  it('is seeded once with the id of db, and a second seed does nothing', async () => {
    const again = await seedDefaultTenant(w.db, { slug: 'other', name: 'Other' });
    expect(again).toMatchObject({ id: DEFAULT_TENANT_ID, slug: 'default', name: 'Default', status: 'active' });
    expect(await w.db.$count(tenants)).toBe(1);
  });

  it('has migration SQL that inserts the row once', async () => {
    await w.db.delete(tenants);
    const text = defaultTenantSql({ slug: 'main', name: "Owner's" });
    expect(text).toBe(
      `INSERT INTO "tenancy_tenants" ("id", "slug", "name", "status") VALUES ('${DEFAULT_TENANT_ID}', 'main', 'Owner''s', 'active') ON CONFLICT DO NOTHING;`,
    );
    await w.db.execute(sql.raw(text));
    await w.db.execute(sql.raw(text));
    expect(await w.db.select().from(tenants)).toMatchObject([{ id: DEFAULT_TENANT_ID, slug: 'main', name: "Owner's" }]);
  });

  it('fails with tenancy.default.slug when another tenant has the slug', async () => {
    await w.db.delete(tenants);
    await w.db.insert(tenants).values({ slug: 'default', name: 'Squatter' });
    await expect(seedDefaultTenant(w.db)).rejects.toMatchObject({ code: 'tenancy.default.slug' });
  });
});

describe('TenantService', () => {
  it('creates a tenant and finds it by id and by slug', async () => {
    const acme = await service.create(SYSTEM, { slug: 'acme', name: ' Acme ' });
    expect(acme).toMatchObject({ slug: 'acme', name: 'Acme', status: 'active' });
    expect(await service.get(acme.id)).toEqual(acme);
    expect(await service.bySlug('acme')).toEqual(acme);
    expect(await service.get('not-a-uuid')).toBeUndefined();
    expect(await service.bySlug('Not_A_Slug')).toBeUndefined();
    expect((await service.list(SYSTEM)).map((t) => t.slug)).toEqual(['acme', 'default']);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it('refuses a taken slug, a bad slug and an empty name', async () => {
    await service.create(SYSTEM, { slug: 'acme', name: 'Acme' });
    await expect(service.create(SYSTEM, { slug: 'acme', name: 'Again' })).rejects.toMatchObject({ code: 'tenancy.tenant.exists' });
    await expect(service.create(SYSTEM, { slug: 'Acme Inc', name: 'x' })).rejects.toMatchObject({ code: 'tenancy.tenant.slug' });
    await expect(service.create(SYSTEM, { slug: 'beta', name: '  ' })).rejects.toMatchObject({ code: 'tenancy.tenant.name' });
  });

  it('needs tenancy.write in the default tenant to create, and tenancy.read there to list', async () => {
    const acme = await service.create(SYSTEM, { slug: 'acme', name: 'Acme' });
    const admin = await w.member('admin', acme.id, ['tenancy.read', 'tenancy.write']);
    await expect(service.create(admin, { slug: 'beta', name: 'Beta' })).rejects.toMatchObject({
      code: 'tenancy.denied',
      context: { permission: 'tenancy.write', tenantId: DEFAULT_TENANT_ID },
    });
    await expect(service.list(admin)).rejects.toMatchObject({ code: 'tenancy.denied' });
    const platform = await w.member('platform', DEFAULT_TENANT_ID, ['tenancy.read', 'tenancy.write']);
    expect((await service.create(platform, { slug: 'beta', name: 'Beta' })).slug).toBe('beta');
  });

  it('lets a tenant admin rename the own tenant only', async () => {
    const acme = await service.create(SYSTEM, { slug: 'acme', name: 'Acme' });
    const beta = await service.create(SYSTEM, { slug: 'beta', name: 'Beta' });
    const admin = await w.member('admin', acme.id, ['tenancy.write']);
    expect((await service.rename(admin, acme.id, 'Acme Two')).name).toBe('Acme Two');
    await expect(service.rename(admin, beta.id, 'Mine')).rejects.toMatchObject({ code: 'tenancy.denied' });
    await expect(service.rename(SYSTEM, '0190f0f0-0000-7000-8000-0000000000ff', 'x')).rejects.toMatchObject({ code: 'tenancy.tenant.unknown' });
  });

  it('refuses a page over config key tenancy.pageMax', async () => {
    const small = new TenantService(w.db, w.rbac, changes, undefined, tenancyConfig.parse({ pageMax: 2 }).pageMax);
    await expect(small.page(SYSTEM, { limit: 3, offset: 0 })).rejects.toMatchObject({ code: 'db.page.invalid' });
    expect((await small.page(SYSTEM, { limit: 2, offset: 0 })).rows.length).toBeLessThanOrEqual(2);
  });

  it('pages the tenants newest first, filters by a part of the slug or the name, and counts the matches', async () => {
    await service.create(SYSTEM, { slug: 'acme', name: 'Acme Shop' });
    await service.create(SYSTEM, { slug: 'beta', name: 'Beta' });
    await service.create(SYSTEM, { slug: 'gamma', name: 'Acme_Two' });
    const order = ['default', 'acme', 'beta', 'gamma'];
    for (const [i, slug] of order.entries()) await w.db.update(tenants).set({ createdAt: new Date(Date.UTC(2026, 0, 1 + i)) }).where(eq(tenants.slug, slug));
    const first = await service.page(SYSTEM, { limit: 2, offset: 0 });
    expect(first.total).toBe(4);
    expect(first.rows.map((t) => t.slug)).toEqual(['gamma', 'beta']);
    expect((await service.page(SYSTEM, { limit: 2, offset: 2 })).rows.map((t) => t.slug)).toEqual(['acme', 'default']);
    const acme = await service.page(SYSTEM, { q: ' ACME ', limit: 25, offset: 0 });
    expect(acme).toMatchObject({ total: 2 });
    expect(acme.rows.map((t) => t.slug)).toEqual(['gamma', 'acme']);
    expect((await service.page(SYSTEM, { q: 'e_t', limit: 25, offset: 0 })).rows.map((t) => t.slug)).toEqual(['gamma']);
    expect(await service.page(SYSTEM, { q: '%', limit: 25, offset: 0 })).toEqual({ rows: [], total: 0 });
    await expect(service.page(SYSTEM, { limit: 201, offset: 0 })).rejects.toMatchObject({ code: 'db.page.invalid' });
    await expect(service.page(SYSTEM, { limit: 10, offset: -1 })).rejects.toMatchObject({ code: 'db.page.invalid' });
    const admin = await w.member('admin', (await service.bySlug('acme'))!.id, ['tenancy.read']);
    await expect(service.page(admin, { limit: 10, offset: 0 })).rejects.toMatchObject({ code: 'tenancy.denied' });
  });

  it('reads one tenant for a platform operator, and throws not-found for a missing one', async () => {
    const acme = await service.create(SYSTEM, { slug: 'acme', name: 'Acme' });
    expect(await service.read(SYSTEM, acme.id)).toEqual(acme);
    await expect(service.read(SYSTEM, '0190f0f0-0000-7000-8000-0000000000ff')).rejects.toMatchObject({ code: 'tenancy.tenant.not-found' });
    const admin = await w.member('admin', acme.id, ['tenancy.read']);
    await expect(service.read(admin, acme.id)).rejects.toMatchObject({ code: 'tenancy.denied' });
  });

  it('updates the name and the status from the default tenant only', async () => {
    const acme = await service.create(SYSTEM, { slug: 'acme', name: 'Acme' });
    expect(await service.update(SYSTEM, acme.id, { name: ' Acme Two ', status: 'suspended' })).toMatchObject({ name: 'Acme Two', status: 'suspended' });
    expect(await service.update(SYSTEM, acme.id, {})).toMatchObject({ name: 'Acme Two', status: 'suspended' });
    await expect(service.update(SYSTEM, acme.id, { name: ' ' })).rejects.toMatchObject({ code: 'tenancy.tenant.name' });
    await expect(service.update(SYSTEM, DEFAULT_TENANT_ID, { status: 'suspended' })).rejects.toMatchObject({ code: 'tenancy.tenant.default' });
    await expect(service.update(SYSTEM, '0190f0f0-0000-7000-8000-0000000000ff', { name: 'x' })).rejects.toMatchObject({ code: 'tenancy.tenant.unknown' });
    await expect(service.update(SYSTEM, '0190f0f0-0000-7000-8000-0000000000ff', {})).rejects.toMatchObject({ code: 'tenancy.tenant.unknown' });
    const admin = await w.member('admin', acme.id, ['tenancy.write']);
    await expect(service.update(admin, acme.id, { name: 'Mine' })).rejects.toMatchObject({ code: 'tenancy.denied' });
  });

  it('lists the active tenants where the user holds a role, and every active tenant for a global role', async () => {
    const acme = await service.create(SYSTEM, { slug: 'acme', name: 'Acme' });
    const beta = await service.create(SYSTEM, { slug: 'beta', name: 'Beta' });
    const gone = await service.create(SYSTEM, { slug: 'gone', name: 'Gone' });
    await w.member('alice', acme.id, ['tenancy.read']);
    const alice = await w.member('alice2', beta.id, ['tenancy.read']);
    await w.rbac.assign(SYSTEM, 'alice2', (await w.rbac.rolesOf('alice', acme.id))[0]!.id, acme.id);
    await w.member('alice3', gone.id, ['tenancy.read']);
    await service.setStatus(SYSTEM, gone.id, 'suspended');
    expect((await service.mine(alice)).map((t) => t.slug)).toEqual(['acme', 'beta']);
    expect(await service.mine({ userId: 'nobody', tenantId: acme.id })).toEqual([]);
    expect(await service.mine({ userId: 'alice3', tenantId: gone.id })).toEqual([]);
    const global = await w.rbac.createRole(SYSTEM, { slug: 'global', label: 'Global' });
    await w.rbac.grant(SYSTEM, global.id, ['tenancy.read']);
    await w.rbac.assign(SYSTEM, 'root', global.id);
    expect((await service.mine({ userId: 'root', tenantId: DEFAULT_TENANT_ID })).map((t) => t.slug)).toEqual(['acme', 'beta', 'default']);
  });

  it('suspends and resumes a tenant, never the default tenant, and only from the default tenant', async () => {
    const acme = await service.create(SYSTEM, { slug: 'acme', name: 'Acme' });
    const admin = await w.member('admin', acme.id, ['tenancy.write']);
    await expect(service.setStatus(admin, acme.id, 'suspended')).rejects.toMatchObject({ code: 'tenancy.denied' });
    expect((await service.setStatus(SYSTEM, acme.id, 'suspended')).status).toBe('suspended');
    expect((await service.setStatus(SYSTEM, acme.id, 'active')).status).toBe('active');
    await expect(service.setStatus(SYSTEM, DEFAULT_TENANT_ID, 'suspended')).rejects.toMatchObject({ code: 'tenancy.tenant.default' });
  });
});

describe('TenantService in the transaction of a caller', () => {
  const rollback = new Error('the caller rolls back');

  async function createThenRollBack(svc: TenantService): Promise<void> {
    await expect(
      w.db.transaction(async (tx) => {
        await svc.create(SYSTEM, { slug: 'rolled', name: 'Rolled' }, { tx });
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  }

  it('calls the in-process listener after the commit and never after a rollback', async () => {
    const app = createApp({ providers: [], config: {}, logger: jsonLogger({ write: () => undefined }) });
    const seen: string[] = [];
    app.events.on(tenantCreated, (p) => void seen.push(p.slug));
    const svc = new TenantService(w.db, w.rbac, changes, app.events);
    await createThenRollBack(svc);
    expect(seen).toEqual([]);
    await w.db.transaction(async (tx) => {
      await svc.create(SYSTEM, { slug: 'kept', name: 'Kept' }, { tx });
      expect(seen).toEqual([]);
    });
    expect(seen).toEqual(['kept']);
  });

  it('writes the outbox row in the transaction of the caller, so a rollback leaves none', async () => {
    await createQueueTables(w.db);
    const app = createApp({ providers: [], config: {}, logger: jsonLogger({ write: () => undefined }) });
    const box = new Outbox(w.db);
    app.events.setTransport((name, payload, tx) => box.publish(name, payload, tx));
    const svc = new TenantService(w.db, w.rbac, changes, app.events);
    await createThenRollBack(svc);
    expect(await w.db.select().from(outboxEvents)).toEqual([]);
    await w.db.transaction((tx) => svc.create(SYSTEM, { slug: 'kept', name: 'Kept' }, { tx }));
    const rows = await w.db.select().from(outboxEvents);
    expect(rows.map((r) => [r.name, (r.payload as { slug: string }).slug])).toEqual([[tenantCreated.name, 'kept']]);
  });
});
