import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { configAudit, IMPORT_TEXT_REASON, importLegacyConfig, REDACTED } from '../../../src/index.mts';
import { createTestConfig } from '../../../src/testing/index.mts';
import { registry } from '../../support/registry.mts';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** Legacy tables that hold each value as JSON text. */
async function legacyTables(db: Db): Promise<void> {
  await db.execute(sql`create table dynamic_config (key text primary key, value text not null, updated_by text not null, updated_at timestamptz not null default now())`);
  await db.execute(
    sql`create table dynamic_config_audit (id uuid primary key default gen_random_uuid(), key text not null, old_value text, new_value text, reason text not null, updated_by text not null, created_at timestamptz not null default now())`,
  );
  await db.execute(sql`insert into dynamic_config values
    ('feed.mode', '"fast"', 'op:admin', '2026-10-02T10:00:00Z'),
    ('abuse.signup_limit_per_hour', '-5', 'op:bob', '2026-10-03T10:00:00Z'),
    ('sending.daily_cap', '500', 'op:admin', '2026-10-04T10:00:00Z')`);
  await db.execute(sql`insert into dynamic_config_audit (key, old_value, new_value, reason, updated_by, created_at) values
    ('feed.mode', '"safe"', '"fast"', 'faster feed for the launch', 'op:admin', '2026-10-02T10:00:00Z'),
    ('feed.mode', null, '"safe"', 'first value', 'op:admin', '2026-10-01T10:00:00Z')`);
}

async function setup() {
  const t = await createTestConfig(registry);
  closers.push(t.close);
  await legacyTables(t.db);
  return t;
}

describe('importLegacyConfig', () => {
  it('moves valid values to override rows and keeps the history with actor, reason and time', async () => {
    const { db, config } = await setup();
    const report = await importLegacyConfig(db, registry, { table: 'dynamic_config', auditTable: 'dynamic_config_audit' });
    expect(report).toEqual({
      history: 2,
      current: ['feed.mode'],
      imported: [{ key: 'feed.mode', scope: 'global', scopeId: '', text: false }],
      skipped: [
        { key: 'abuse.signup_limit_per_hour', why: 'the value fails the schema: Too small: expected number to be >=0' },
        { key: 'sending.daily_cap', why: 'the registry has no such key' },
      ],
    });
    await config.refresh();
    expect(config.list().find((r) => r.key === 'feed.mode')).toMatchObject({ value: 'fast', source: 'global', updatedBy: 'op:admin', reason: 'imported from dynamic_config' });
    const history = await config.history('feed.mode');
    expect(history.map((h) => [h.oldValue, h.newValue, h.updatedBy, h.reason, h.createdAt.toISOString()])).toEqual([
      ['safe', 'fast', 'op:admin', 'faster feed for the launch', '2026-10-02T10:00:00.000Z'],
      [undefined, 'safe', 'op:admin', 'first value', '2026-10-01T10:00:00.000Z'],
    ]);
  });

  it('writes one audit row per value when there is no audit table', async () => {
    const { db, config } = await setup();
    const report = await importLegacyConfig(db, registry, { table: 'dynamic_config', auditTable: null });
    expect(report.history).toBe(1);
    expect((await config.history('feed.mode')).map((h) => [h.newValue, h.reason])).toEqual([['fast', 'imported from dynamic_config']]);
  });

  it('redacts the history of a secret key in the import and in history', async () => {
    const { db, config } = await setup();
    await db.execute(sql`insert into dynamic_config_audit (key, old_value, new_value, reason, updated_by, created_at) values
      ('worker.api_key', '"old-legacy-token"', '"new-legacy-token"', 'rotated', 'op:admin', '2026-10-05T10:00:00Z')`);
    await importLegacyConfig(db, registry, { table: 'dynamic_config', auditTable: 'dynamic_config_audit' });
    expect((await config.history('worker.api_key')).map((h) => [h.oldValue, h.newValue, h.reason])).toEqual([[REDACTED, REDACTED, 'rotated']]);
    const stored = await db.execute(sql`select old_value, new_value from config_audit where key = 'worker.api_key'`);
    expect(JSON.stringify(stored)).not.toContain('legacy-token');
  });

  it('redacts a secret value that config_audit already holds when history reads it', async () => {
    const { db, config } = await setup();
    await db.insert(configAudit).values({ key: 'worker.api_key', scope: 'global', scopeId: '', oldValue: null, newValue: 'stored-legacy-token', updatedBy: 'op:admin', reason: 'old row' });
    expect((await config.history('worker.api_key')).map((h) => [h.oldValue, h.newValue])).toEqual([[undefined, REDACTED]]);
  });

  it('writes nothing in a second run because config_audit holds rows', async () => {
    const { db } = await setup();
    await importLegacyConfig(db, registry, { table: 'dynamic_config', auditTable: 'dynamic_config_audit' });
    const error = await importLegacyConfig(db, registry, { table: 'dynamic_config', auditTable: 'dynamic_config_audit' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'config.import.not_empty' });
  });

  it('counts the rows and writes nothing in a dry run', async () => {
    const { db, config } = await setup();
    expect((await importLegacyConfig(db, registry, { table: 'dynamic_config', auditTable: 'dynamic_config_audit', dryRun: true })).current).toEqual(['feed.mode']);
    expect(await config.history('feed.mode')).toEqual([]);
  });
});

/** A legacy table with `name`, `set_by`, epoch seconds and a reason per row. */
async function settingsKv(db: Db): Promise<void> {
  await db.execute(sql`create table settings_kv (name text primary key, value text not null, set_by text not null, updated_at double precision not null, reason text)`);
  await db.execute(sql`insert into settings_kv values
    ('feed.mode', '"fast"', 'op:admin', 1763500000.5, 'faster feed'),
    ('abuse.signup_limit_per_hour', '7', 'op:bob', 1763600000, null)`);
}

describe('importLegacyConfig with a column map', () => {
  it('reads mapped columns, epoch seconds and the reason of each legacy row', async () => {
    const { db, config } = await setup();
    await settingsKv(db);
    const columns = { key: 'name', updated_by: 'set_by' } as const;
    const report = await importLegacyConfig(db, registry, { table: 'settings_kv', auditTable: null, columns, epochUnit: 's' });
    expect(report).toMatchObject({ history: 2, current: ['feed.mode', 'abuse.signup_limit_per_hour'], skipped: [] });
    await config.refresh();
    const rows = config.list().filter((row) => row.source === 'global');
    expect(rows.map((row) => [row.key, row.value, row.updatedBy, row.reason, row.updatedAt?.toISOString()])).toEqual([
      ['abuse.signup_limit_per_hour', 7, 'op:bob', 'imported from settings_kv', new Date(1763600000 * 1000).toISOString()],
      ['feed.mode', 'fast', 'op:admin', 'faster feed', new Date(1763500000.5 * 1000).toISOString()],
    ]);
    expect((await config.history('feed.mode')).map((h) => [h.reason, h.createdAt.toISOString()])).toEqual([['faster feed', new Date(1763500000500).toISOString()]]);
  });
});

/** A legacy table with scoped rows, old key names and a text value. */
async function scopedLegacy(db: Db): Promise<void> {
  await db.execute(sql`create table legacy_settings (key text not null, value text not null, updated_by text not null, owner text)`);
  await db.execute(sql`insert into legacy_settings values
    ('legacy.REQUESTS_PER_HOUR', '30', 'op:admin', null),
    ('legacy.REQUESTS_PER_HOUR', '40', 'op:admin', 'tenant:t1'),
    ('feed.mode', '"fast"', 'op:bob', 'tenant:t1'),
    ('feed.mode', '"fast"', 'op:bob', 'planet'),
    ('feed.banner', 'Spring sale', 'op:bob', 'global')`);
}

describe('importLegacyConfig with scopes, renames and text values', () => {
  it('moves scoped and renamed rows and keeps a text value as a JSON string', async () => {
    const { db, config } = await setup();
    await scopedLegacy(db);
    const renames = { 'legacy.REQUESTS_PER_HOUR': 'abuse.signup_limit_per_hour' };
    const report = await importLegacyConfig(db, registry, { table: 'legacy_settings', auditTable: null, scopeColumn: 'owner', renames });
    expect(report.imported).toEqual([
      { key: 'abuse.signup_limit_per_hour', scope: 'global', scopeId: '', text: false },
      { key: 'abuse.signup_limit_per_hour', scope: 'tenant', scopeId: 't1', text: false },
      { key: 'feed.banner', scope: 'global', scopeId: '', text: true },
    ]);
    expect(report.skipped).toEqual([
      { key: 'feed.mode', why: 'the key takes no tenant row' },
      { key: 'feed.mode', why: 'the scope "planet" is not global or <scope>:<id>' },
    ]);
    await config.refresh();
    expect([config.get('abuse.signup_limit_per_hour'), config.get('abuse.signup_limit_per_hour', { tenantId: 't1' })]).toEqual([30, 40]);
    expect(config.list().find((row) => row.key === 'feed.banner')).toMatchObject({ value: 'Spring sale', reason: IMPORT_TEXT_REASON });
    expect((await config.history('abuse.signup_limit_per_hour', { scope: 'tenant' })).map((h) => [h.scopeId, h.newValue])).toEqual([['t1', 40]]);
  });

  it('appends to a config_audit that holds rows with append', async () => {
    const { db, config } = await setup();
    await config.set('feed.mode', 'safe', 'ann', 'before the import');
    await importLegacyConfig(db, registry, { table: 'dynamic_config', auditTable: 'dynamic_config_audit', append: true });
    expect((await config.history('feed.mode')).map((h) => h.reason)).toEqual(['faster feed for the launch', 'first value', 'before the import']);
    await config.refresh();
    expect(config.get('feed.mode')).toBe('fast');
  });
});
