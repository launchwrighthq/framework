import { currentTenant, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { afterEach, describe, expect, it } from 'vitest';
import { asTenantSlug, forEachTenant, TenantService } from '../../../src/index.mts';
import { bindTenants, releaseTenants } from '../../../src/services/each.mts';
import { SYSTEM, world } from '../../support/world.mts';

const undo: Array<() => unknown> = [];
afterEach(async () => {
  for (const fn of undo.splice(0)) await fn();
});

/** Binds the tenants acme, beta and the default one. Beta is suspended. */
async function bound(): Promise<{ acme: string; beta: string }> {
  const w = await world();
  const service = new TenantService(w.db, w.rbac);
  const acme = await service.create(SYSTEM, { slug: 'acme', name: 'Acme' });
  const beta = await service.create(SYSTEM, { slug: 'beta', name: 'Beta' });
  await service.setStatus(SYSTEM, beta.id, 'suspended');
  bindTenants(service);
  undo.push(
    () => releaseTenants(service),
    () => w.db.close(),
  );
  return { acme: acme.id, beta: beta.id };
}

describe('forEachTenant', () => {
  it('runs once per active tenant by slug, one after the other, in the tenant of the turn', async () => {
    const { acme } = await bound();
    const seen: string[] = [];
    await forEachTenant(async (t) => {
      seen.push(`start ${t.slug} ${currentTenant()}`);
      await Promise.resolve();
      seen.push(`end ${t.slug} ${currentTenant()}`);
    });
    expect(seen).toEqual([`start acme ${acme}`, `end acme ${acme}`, `start default ${DEFAULT_TENANT_ID}`, `end default ${DEFAULT_TENANT_ID}`]);
  });

  it('stops at the first error and gives it to the caller as it is', async () => {
    await bound();
    const failure = new Error('first tenant');
    let turns = 0;
    const run = forEachTenant(() => {
      turns += 1;
      throw failure;
    });
    await expect(run).rejects.toBe(failure);
    expect(turns).toBe(1);
  });

  it('throws tenancy.unbound outside a booted app', async () => {
    await expect(forEachTenant(() => undefined)).rejects.toMatchObject({ code: 'tenancy.unbound' });
  });
});

describe('asTenantSlug', () => {
  it('runs as the tenant with the slug, also a suspended one, and refuses an unknown slug', async () => {
    const { beta } = await bound();
    expect(await asTenantSlug('beta', () => currentTenant())).toBe(beta);
    await expect(asTenantSlug('nobody', () => undefined)).rejects.toMatchObject({ code: 'tenancy.tenant.unknown', context: { slug: 'nobody' } });
  });

  it('takes the tenants of an app that registered its providers and did not boot', async () => {
    const w = await world();
    undo.push(() => w.db.close());
    expect(await asTenantSlug('default', () => currentTenant(), new TenantService(w.db, w.rbac))).toBe(DEFAULT_TENANT_ID);
  });
});
