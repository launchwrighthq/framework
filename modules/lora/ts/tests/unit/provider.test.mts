import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { BootError, createApp } from '@launchwrighthq/kernel';
import { type Actor, OWNER_ROLE_ID, PERMISSIONS, RBAC, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { describe, expect, it } from 'vitest';
import { LORA, loraProvider, loras } from '../../src/index.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('loraProvider', () => {
  it('binds LORA, registers its leaves, and writes through the table map', async () => {
    const app = createApp({
      providers: [dbProvider, rbacProvider, loraProvider],
      config: { db: { driver: 'pglite', tables: { lora: { loras: 'lora_catalog' } } } },
    });
    await app.boot();
    expect(app.get(DB).tableName('lora', 'loras')).toBe('lora_catalog');
    expect(app.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['lora.read', 'lora.write', 'lora.review']));
    expect(app.bindings().find((b) => b.token === 'lora')).toMatchObject({ boundBy: 'lora', lifetime: 'singleton' });

    await createTables(app.get(DB), [roles, rolePermissions, userRoles, loras]);
    const system: Actor = { userId: 'system', tenantId: T1, via: 'system' };
    await app.get(RBAC).assign(system, 'boss', OWNER_ROLE_ID, T1);
    const boss: Actor = { userId: 'boss', tenantId: T1 };
    const row = await app.get(LORA).register(boss, {
      owner: { kind: 'tenant' },
      name: 'style',
      baseModel: 'sdxl',
      sha256: 'b'.repeat(64),
      sizeBytes: 10,
      storageKey: 'lora/x.safetensors',
    });
    expect(await app.get(LORA).review(boss, row.id, 'approved')).toMatchObject({ reviewStatus: 'approved' });
    expect(await app.get(LORA).list(boss)).toHaveLength(1);
    await app.shutdown();
  });

  it('fails at boot with BootError when the rbac provider is missing', () => {
    let error: unknown;
    try {
      createApp({ providers: [dbProvider, loraProvider], config: { db: { driver: 'pglite' } } });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'kernel.provider.missing', context: { module: 'lora', missing: 'rbac' } });
  });

  it('fails at boot with BootError that names a bad lora key', async () => {
    const error = await failure(
      (async () => createApp({ providers: [dbProvider, rbacProvider, loraProvider], config: { db: { driver: 'pglite' }, lora: { maxLimit: 0 } }, env: 'production' }))(),
    );
    expect(error).toBeInstanceOf(BootError);
    expect((error as Error).message).toMatch(/lora\.maxLimit/);
  });
});
