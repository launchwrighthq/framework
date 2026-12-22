import { afterEach, describe, expect, it } from 'vitest';
import { acrossTenants, asTenant, bindTenant, currentTenant, inTenants, rawInTenant, requireTenant, runInTenantFrame } from '../../../src/index.mts';
import { ambientTenant, bindAppTenant, keepTenant, releaseAppTenant, withoutTenant } from '../../../src/services/tenant-context.mts';

const A = '0190f0f0-0000-7000-8000-00000000000a';
const B = '0190f0f0-0000-7000-8000-00000000000b';
const refused = (code: string) => expect.objectContaining({ code });

const apps = [{}, {}] as const;
afterEach(() => apps.forEach(releaseAppTenant));

describe('bindTenant', () => {
  it('sets the tenant of the open frame for all code after it', async () => {
    const seen = await runInTenantFrame(async () => {
      const before = currentTenant();
      bindTenant(A);
      await Promise.resolve();
      return [before, currentTenant(), requireTenant()];
    });
    expect(seen).toEqual([undefined, A, A]);
    expect(currentTenant()).toBeUndefined();
  });

  it('accepts the same tenant again and refuses a second tenant', () => {
    runInTenantFrame(() => {
      bindTenant(A);
      bindTenant(A.toUpperCase());
      expect(() => bindTenant(B)).toThrow(refused('db.tenant.rebound'));
      expect(currentTenant()).toBe(A);
    });
  });

  it('refuses a call without a frame, a frame of several tenants and an id that is not a UUID', async () => {
    expect(() => bindTenant(A)).toThrow(refused('db.tenant.missing'));
    await expect(inTenants([A], () => bindTenant(A))).rejects.toEqual(refused('db.tenant.rebound'));
    expect(() => runInTenantFrame(() => bindTenant('acme'))).toThrow(refused('db.tenant.invalid'));
  });
});

describe('asTenant', () => {
  it('nests a tenant in the frame of another one and gives the outer tenant back', async () => {
    const seen = await asTenant(A, async () => [currentTenant(), await asTenant(B, () => currentTenant()), currentTenant()]);
    expect(seen).toEqual([A, B, A]);
  });

  it('awaits a thenable of fn inside the frame', async () => {
    const lazy = { then: (done: (tenant: string | undefined) => unknown) => done(currentTenant()) } as unknown as PromiseLike<string | undefined>;
    expect(await asTenant(A, () => lazy)).toBe(A);
  });
});

describe('requireTenant', () => {
  it('throws db.tenant.missing with no tenant, with several and across all', async () => {
    const missing = refused('db.tenant.missing');
    expect(() => requireTenant()).toThrow(missing);
    await expect(inTenants([A, B], () => requireTenant())).rejects.toEqual(missing);
    await expect(acrossTenants('a test of all tenants', () => requireTenant())).rejects.toEqual(missing);
  });
});

describe('the default tenant of an app', () => {
  it('is the tenant outside a bound frame only', async () => {
    bindAppTenant(apps[0], A);
    expect(currentTenant()).toBe(A);
    expect(runInTenantFrame(() => currentTenant())).toBe(A);
    expect(await asTenant(B, () => currentTenant())).toBe(B);
    expect(ambientTenant(null)).toEqual({ kind: 'none' });
  });

  it('is no tenant outside a frame while two apps differ, and each frame keeps the one of its app', async () => {
    bindAppTenant(apps[0], A);
    bindAppTenant(apps[1], null);
    expect(currentTenant()).toBeUndefined();
    expect([A, null].map((own) => runInTenantFrame(() => currentTenant(), own))).toEqual([A, undefined]);
    const nested = await runInTenantFrame(() => asTenant(B, () => [runInTenantFrame(() => currentTenant()), withoutTenant(currentTenant)()]), A);
    expect(nested).toEqual([A, A]);
    releaseAppTenant(apps[1]);
    expect(currentTenant()).toBe(A);
  });
});

describe('rawInTenant', () => {
  it('allows raw SQL for the ambient tenant and gives its id to fn', async () => {
    const seen = await asTenant(A, () => rawInTenant('a query with a window', (tenant) => ({ tenant, ambient: ambientTenant() })));
    expect(seen).toEqual({ tenant: A, ambient: { kind: 'one', tenant: A, raw: true } });
  });

  it('refuses an empty reason and a call without a tenant', async () => {
    await expect(asTenant(A, () => rawInTenant(' ', () => 1))).rejects.toEqual(refused('db.tenant.reason'));
    await expect(rawInTenant('no tenant here', () => 1)).rejects.toEqual(refused('db.tenant.missing'));
    await expect(acrossTenants('', () => 1)).rejects.toEqual(refused('db.tenant.reason'));
  });
});

describe('keepTenant and withoutTenant', () => {
  it('run a later callback in the frame that made it, or outside every frame', async () => {
    const later = await asTenant(A, () => ({ kept: keepTenant(currentTenant), outside: withoutTenant(currentTenant) }));
    expect(await asTenant(B, () => [later.kept(), later.outside()])).toEqual([A, undefined]);
  });
});
