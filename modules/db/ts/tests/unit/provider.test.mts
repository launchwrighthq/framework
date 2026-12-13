import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BootError, createApp } from '@launchwrighthq/kernel';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { col, DB, dbProvider, DEFAULT_TENANT_ID, scopedQuery, table, TENANT_SCOPE, tenantScope } from '../../src/index.mts';
import { users } from '../support/auth-schema.mts';
import { KIT_BASELINE, KIT_HISTORY } from '../support/drizzle-kit.mts';

async function boot(config: Record<string, unknown>, env?: string) {
  const app = createApp({ providers: [dbProvider], config, ...(env ? { env } : {}) });
  await app.boot();
  return app;
}

describe('dbProvider', () => {
  it('fails at boot with BootError that names db.url and the env file when the pg driver has no url', async () => {
    const error = await boot({ db: { driver: 'pg' } }, 'production').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ context: { module: 'db', key: 'db.url', envFile: '.env.production' } });
    expect((error as Error).message).toMatch(/module "db".*key "db\.url".*\.env\.production/);
  });

  it('fails at boot when the database does not answer', async () => {
    const error = await boot({ db: { driver: 'pg', url: 'postgresql://nobody:x@127.0.0.1:1/none' } }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'db.connect', context: { key: 'db.url', envFile: '.env' } });
  });

  it('binds DB, applies the table map, and closes the database at shutdown', async () => {
    const app = await boot({ db: { driver: 'pglite', tables: { auth: { users: 'members' } } } });
    expect(app.get(DB).dialect).toBe('pglite');
    expect(app.get(DB).tableName('auth', 'users')).toBe('members');
    expect(app.get(DB).renameBy).toBe('name');
    expect(app.get(DB).select().from(users).toSQL().sql).toContain('from "members"');
    expect(app.bindings().find((b) => b.token === 'db')).toMatchObject({ boundBy: 'db', lifetime: 'singleton' });
    await app.shutdown();
  });

  it('keeps the name of an app table when the map renames a module table', async () => {
    const orders = table('app', 'orders', { id: col.id() });
    const telegramUsers = table('telegram', 'users', { id: col.id() });
    const app = await boot({ db: { driver: 'pglite', tables: { telegram: { users: 'telegram_module_users' } } } });
    expect(app.get(DB).select().from(orders).toSQL().sql).toBe('select "id" from "orders"');
    expect(app.get(DB).select().from(telegramUsers).toSQL().sql).toBe('select "id" from "telegram_module_users"');
    await app.shutdown();
  });

  it('renames only the tables of table() with db.renameBy identity', async () => {
    const legacy = pgTable('auth_users', { id: text('id').primaryKey() });
    const app = await boot({ db: { driver: 'pglite', tables: { auth: { users: 'members' } }, renameBy: 'identity' } });
    expect(app.get(DB).renameBy).toBe('identity');
    expect(app.get(DB).select({ id: users.id }).from(users).toSQL().sql).toBe('select "id" from "members"');
    expect(app.get(DB).select().from(legacy).toSQL().sql).toBe('select "id" from "auth_users"');
    await app.shutdown();
  });

  it('throws db.tenant.missing for TENANT_SCOPE in a scope that has no tenant', async () => {
    const app = await boot({ db: { driver: 'pglite' } });
    const scope = app.createScope();
    expect(() => scope.get(TENANT_SCOPE)).toThrow(expect.objectContaining({ code: 'db.tenant.missing' }));
    const tenant = app.createScope();
    tenant.instance(TENANT_SCOPE, tenantScope(DEFAULT_TENANT_ID));
    expect(() => scopedQuery(tenant.get(DB), users, tenant.get(TENANT_SCOPE))).not.toThrow();
    await app.shutdown();
  });

  it('gives the default tenant to each scope when defaultTenant is true', async () => {
    const app = await boot({ db: { driver: 'pglite', defaultTenant: true } });
    expect(app.createScope().get(TENANT_SCOPE).tenantId).toBe(DEFAULT_TENANT_ID);
    await app.shutdown();
  });

  it('fails at boot while a migration is pending', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-db-boot-'));
    await writeFile(join(dir, '0000_init.sql'), 'CREATE TABLE "t" ("id" integer);\n');
    const error = await boot({ db: { driver: 'pglite', migrations: dir } }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'db.migrations.pending', context: { key: 'db.migrations', pending: ['0000_init.sql'] } });
  });

  it('fails at boot while the baseline of an adopted drizzle-kit history is pending', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-db-boot-'));
    const error = await boot({ db: { driver: 'pglite', migrations: dir, adopt: { from: 'drizzle-kit', folder: KIT_HISTORY } } }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'db.migrations.pending', context: { pending: [KIT_BASELINE] } });
  });
});
