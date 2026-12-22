import type { Db } from '@launchwrighthq/db';
import { type Clock, jsonLogger, z } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigService, type ConfigServiceOptions, defineConfigRegistry, NO_ROW, REDACTED } from '../../../src/index.mts';
import { createTestConfig } from '../../../src/testing/index.mts';
import { registry } from '../../support/registry.mts';
import { CUSTOM_SCOPES, PRECEDENCE, SHARE_FAMILY, scopedRegistry } from '../../support/scoped.mts';

const TENANT = 'tenant-a';
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

async function setup(opts: Partial<Omit<ConfigServiceOptions, 'db'>> = {}) {
  const { registry: chosen = registry, ...rest } = opts;
  const t = await createTestConfig(chosen, rest);
  closers.push(t.close);
  return t;
}

/** A second process on the same database. */
async function peer(db: Db, opts: { refreshMs?: number; machineId?: string; clock?: Clock } = {}): Promise<ConfigService> {
  const s = new ConfigService({ db, registry, machineId: opts.machineId ?? 'peer-machine', refreshMs: opts.refreshMs ?? 0, ...(opts.clock ? { clock: opts.clock } : {}) });
  await s.start();
  closers.push(() => s.stop());
  return s;
}

async function insertRow(db: Db, key: string, value: string, scope = 'global', scopeId = ''): Promise<void> {
  await db.execute(
    sql`insert into config_overrides (key, scope, scope_id, value, updated_by, reason) values (${key}, ${scope}, ${scopeId}, ${value}::jsonb, 'sql', 'test')`,
  );
}

const errorOf = async (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );

describe('ConfigService reads', () => {
  it('gives the default when no row applies', async () => {
    const { config } = await setup();
    expect(config.get('abuse.signup_limit_per_hour')).toBe(20);
    expect(config.getOrThrow('feed.banner')).toBeNull();
    expect(() => config.get('abuse.nope')).toThrow(expect.objectContaining({ code: 'config.key.unknown' }));
  });

  it('applies machine over tenant over global over default', async () => {
    const { config } = await setup({ machineId: 'm1' });
    const key = 'abuse.signup_limit_per_hour';
    await config.set(key, 30, 'ann', 'raise the global limit');
    expect(config.get(key)).toBe(30);
    expect(config.get(key, { tenantId: TENANT })).toBe(30);
    await config.set(key, 40, 'ann', 'tenant needs more', { scope: 'tenant', scopeId: TENANT });
    expect(config.get(key, { tenantId: TENANT })).toBe(40);
    expect(config.get(key, { tenantId: 'other' })).toBe(30);
    expect(config.get(key)).toBe(30);
    await config.set(key, 50, 'ann', 'canary machine', { scope: 'machine' });
    expect(config.get(key, { tenantId: TENANT })).toBe(50);
    expect(config.list({ tenantId: TENANT }).find((r) => r.key === key)).toMatchObject({ value: 50, source: 'machine', updatedBy: 'ann', reason: 'canary machine' });
    await config.reset(key, 'ann', 'canary done', { scope: 'machine' });
    expect(config.get(key, { tenantId: TENANT })).toBe(40);
  });

  it('ignores the machine rows of another machine', async () => {
    const { db, config } = await setup({ machineId: 'm1' });
    await insertRow(db, 'feed.mode', '"fast"', 'machine', 'm2');
    await config.refresh();
    expect(config.get('feed.mode')).toBe('safe');
    expect((await peer(db, { machineId: 'm2' })).get('feed.mode')).toBe('fast');
  });

  it('caches the error of an invalid stored row, and other keys keep working', async () => {
    const { db, config } = await setup();
    await insertRow(db, 'abuse.blocked_countries', '["USA"]');
    await insertRow(db, 'feed.limits', '{"min": 9, "max": 1}');
    await insertRow(db, 'feed.mode', '"fast"');
    await config.refresh();
    expect(config.get('abuse.blocked_countries')).toEqual([]);
    expect(() => config.getOrThrow('abuse.blocked_countries')).toThrow(expect.objectContaining({ code: 'config.stored.invalid' }));
    expect(() => config.getOrThrow('feed.limits')).toThrow(/min must not exceed max/);
    expect(config.get('feed.mode')).toBe('fast');
    expect(config.list().find((r) => r.key === 'abuse.blocked_countries')).toMatchObject({ invalid: true, source: 'default', value: [] });
    expect(config.invalidRow('abuse.blocked_countries')).toMatchObject({ scope: 'global', stored: ['USA'], invalid: true });
    await config.set('abuse.blocked_countries', ['RU'], 'ann', 'fix the bad row');
    expect(config.getOrThrow('abuse.blocked_countries')).toEqual(['RU']);
  });

  it('reads past an invalid row as if it did not exist and logs it once per value', async () => {
    const lines: string[] = [];
    const { db, config } = await setup({ log: jsonLogger({ write: (line) => lines.push(line) }) });
    const key = 'abuse.signup_limit_per_hour';
    await config.set(key, 30, 'ann', 'fleet');
    await insertRow(db, key, '-4', 'tenant', TENANT);
    await config.refresh();
    await config.refresh();
    expect(config.get(key, { tenantId: TENANT })).toBe(30);
    const logged = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((entry) => entry.msg === 'config.stored.invalid');
    expect(logged()).toEqual([expect.objectContaining({ level: 'warn', key, scope: 'tenant', scopeId: TENANT })]);
    await db.execute(sql`update config_overrides set value = '-5'::jsonb where scope = 'tenant'`);
    await config.refresh();
    expect(logged()).toHaveLength(2);
  });
});

describe('ConfigService member defaults and merge', () => {
  const merged = defineConfigRegistry(
    z.object({
      retry: z.object({
        limit: z.object({
          '{kind}': z
            .number()
            .int()
            .min(0)
            .describe('Retries of one kind of job')
            .meta({ defaults: { 'retry.limit.scan': 5 } }),
        }),
      }),
      quota: z.object({
        hard_limit: z.number().int().min(0).describe('Most actions per day at every level').meta({ scopes: ['account', 'group'], merge: 'min' }),
        floor: z.number().describe('Least actions per day at every level').meta({ scopes: ['account'], merge: 'max' }),
      }),
    }),
    { retry: { limit: { '{kind}': 3 } }, quota: { hard_limit: 100, floor: 1 } },
  );

  it('reads the default of a member and the family default of the other members', async () => {
    const { config } = await setup({ registry: merged, scopes: CUSTOM_SCOPES });
    expect([config.get('retry.limit.scan'), config.get('retry.limit.export')]).toEqual([5, 3]);
    const listed = () => config.list().filter((r) => r.key.startsWith('retry.limit.'));
    expect(listed().map((r) => [r.key, r.value, r.source])).toEqual([
      ['retry.limit.{kind}', 3, 'default'],
      ['retry.limit.scan', 5, 'default'],
    ]);
    await config.set('retry.limit.export', 1, 'ann', 'fewer exports');
    expect(listed().map((r) => r.key)).toEqual(['retry.limit.{kind}', 'retry.limit.export', 'retry.limit.scan']);
    await config.set('retry.limit.scan', 7, 'ann', 'more scans');
    expect(config.get('retry.limit.scan')).toBe(7);
    expect(config.list().find((r) => r.key === 'retry.limit.scan')).toMatchObject({ default: 5, value: 7 });
  });

  it('reads the minimum across the scopes of a min key and the maximum of a max key', async () => {
    const { db, config } = await setup({ registry: merged, scopes: CUSTOM_SCOPES });
    const both = config.forScope({ account: 'a1', group: 'g1' });
    await config.set('quota.hard_limit', 50, 'ann', 'fleet');
    await config.set('quota.hard_limit', 80, 'ann', 'account', { scope: 'account', scopeId: 'a1' });
    expect(both.get('quota.hard_limit')).toBe(50);
    await config.set('quota.hard_limit', 20, 'ann', 'group', { scope: 'group', scopeId: 'g1' });
    expect(both.get('quota.hard_limit')).toBe(20);
    expect(config.list(both.read).find((r) => r.key === 'quota.hard_limit')).toMatchObject({ value: 20, source: 'group' });
    await db.execute(sql`update config_overrides set value = '-5'::jsonb where key = 'quota.hard_limit' and scope = 'account'`);
    await config.refresh();
    expect(both.get('quota.hard_limit')).toBe(20);
    await config.set('quota.floor', 2.5, 'ann', 'fleet');
    await config.set('quota.floor', 1, 'ann', 'account', { scope: 'account', scopeId: 'a1' });
    expect(both.get('quota.floor')).toBe(2.5);
  });
});

describe('ConfigService writes', () => {
  it('validates the value and needs an actor and a reason', async () => {
    const { config } = await setup();
    expect(await errorOf(config.set('abuse.signup_limit_per_hour', -1, 'ann', 'r'))).toMatchObject({ code: 'config.value.invalid' });
    expect(await errorOf(config.set('feed.limits', { min: 5, max: 1 }, 'ann', 'r'))).toMatchObject({ code: 'config.value.invalid' });
    expect(await errorOf(config.set('feed.mode', 'fast', 'ann', ' '))).toMatchObject({ code: 'config.reason.missing' });
    expect(await errorOf(config.set('feed.mode', 'fast', '', 'r'))).toMatchObject({ code: 'config.actor.missing' });
    expect(await errorOf(config.set('feed.mode', undefined, 'ann', 'r'))).toMatchObject({ code: 'config.value.invalid' });
  });

  it('refuses a tenant row for a global key and a tenant row with no tenant id', async () => {
    const { config } = await setup();
    expect(await errorOf(config.set('feed.mode', 'fast', 'ann', 'r', { scope: 'tenant', scopeId: TENANT }))).toMatchObject({ code: 'config.scope.denied' });
    expect(await errorOf(config.set('abuse.signup_limit_per_hour', 1, 'ann', 'r', { scope: 'tenant' }))).toMatchObject({ code: 'config.scope.invalid' });
  });

  it('refuses to set or reset a secret key, ignores its stored rows and never shows its value', async () => {
    const { db, config } = await setup();
    expect(await errorOf(config.set('worker.api_key', 'x', 'ann', 'r'))).toMatchObject({ code: 'config.secret' });
    expect(await errorOf(config.reset('worker.api_key', 'ann', 'r'))).toMatchObject({ code: 'config.secret' });
    await insertRow(db, 'worker.api_key', '"from-sql"');
    await config.refresh();
    expect(config.get('worker.api_key')).toBe('placeholder-not-a-secret');
    expect(config.list().find((r) => r.key === 'worker.api_key')).toMatchObject({ value: REDACTED, default: REDACTED, overrides: [] });
    expect(JSON.stringify(config.describe())).not.toContain('placeholder-not-a-secret');
  });

  it('writes an audit row per change and gives the history newest first', async () => {
    const { config } = await setup();
    await config.set('feed.banner', 'hello', 'ann', 'launch');
    await config.set('feed.banner', null, 'bob', 'quiet');
    expect(await config.reset('feed.banner', 'cid', 'back to default')).toBe(true);
    expect(await config.reset('feed.banner', 'cid', 'again')).toBe(false);
    const history = await config.history('feed.banner');
    expect(history.map((h) => [h.oldValue, h.newValue, h.reset, h.updatedBy, h.reason])).toEqual([
      [null, undefined, true, 'cid', 'back to default'],
      ['hello', null, false, 'bob', 'quiet'],
      [undefined, 'hello', false, 'ann', 'launch'],
    ]);
    expect(history[0]?.createdAt).toBeInstanceOf(Date);
    expect(await config.history('feed.banner', { limit: 1 })).toHaveLength(1);
    expect(await config.history('feed.banner', { scope: 'machine' })).toEqual([]);
  });

  it('keeps a boot-only key at its first value until a restart', async () => {
    const { db, config } = await setup();
    const other = await peer(db);
    await other.set('worker.concurrency', 8, 'ann', 'more workers');
    await config.refresh();
    expect(config.get('worker.concurrency')).toBe(4);
    await config.set('worker.concurrency', 9, 'ann', 'even more');
    expect(config.get('worker.concurrency')).toBe(4);
    expect((await peer(db)).get('worker.concurrency')).toBe(9);
  });
});

describe('ConfigService refresh and subscribe', () => {
  it('notifies a subscriber of its keys after a write and after a refresh', async () => {
    const { db, config } = await setup();
    const other = await peer(db);
    const seen: string[][] = [];
    const all: string[][] = [];
    const off = config.subscribe(['feed.mode'], (keys) => seen.push(keys));
    config.subscribe('*', (keys) => all.push(keys));
    await config.set('feed.mode', 'fast', 'ann', 'r');
    await config.set('feed.mode', 'fast', 'ann', 'same value');
    await config.set('feed.banner', 'x', 'ann', 'r');
    await other.set('feed.mode', 'safe', 'bob', 'r');
    await other.set('abuse.blocked_countries', ['DE'], 'bob', 'r');
    expect(await config.refresh()).toEqual(['abuse.blocked_countries', 'feed.mode']);
    expect(await config.refresh()).toEqual([]);
    off();
    await config.set('feed.mode', 'fast', 'ann', 'r');
    expect(seen).toEqual([['feed.mode'], ['feed.mode']]);
    expect(all).toEqual([['feed.mode'], ['feed.banner'], ['abuse.blocked_countries', 'feed.mode'], ['feed.mode']]);
    expect(() => config.subscribe(['abuse.nope'], () => undefined)).toThrow(expect.objectContaining({ code: 'config.key.unknown' }));
  });

  it('keeps notifying after a subscriber throws', async () => {
    const { config } = await setup();
    const fn = vi.fn();
    config.subscribe('*', () => {
      throw new Error('boom');
    });
    config.subscribe('*', fn);
    await config.set('feed.mode', 'fast', 'ann', 'r');
    expect(fn).toHaveBeenCalledWith(['feed.mode']);
  });

  it('runs one load at a time and one more for the calls that came during it', async () => {
    const { config } = await setup();
    const results = await Promise.all([config.refresh(), config.refresh(), config.refresh()]);
    expect(results).toEqual([[], [], []]);
  });

  it('picks up a change from another process on the interval', async () => {
    const { db } = await setup();
    const clock = fakeClock();
    const reader = await peer(db, { refreshMs: 20, machineId: 'reader', clock });
    const writer = await peer(db);
    const seen: string[][] = [];
    const changed = new Promise<string[]>((resolve) =>
      reader.subscribe(['feed.mode'], (keys) => {
        seen.push(keys);
        resolve(keys);
      }),
    );
    await writer.set('feed.mode', 'fast', 'ann', 'r');
    await clock.advance(19);
    expect(seen).toEqual([]);
    expect(reader.get('feed.mode')).toBe('safe');
    await clock.advance(1);
    expect(await changed).toEqual(['feed.mode']);
    expect(reader.get('feed.mode')).toBe('fast');
  });

  it('fails start with config.load when the tables are missing', async () => {
    const { db } = await setup();
    await db.execute(sql`drop table config_overrides`);
    const s = new ConfigService({ db, registry, machineId: 'm', refreshMs: 0 });
    expect(await errorOf(s.start())).toMatchObject({ code: 'config.load' });
  });
});

describe('ConfigService.describe', () => {
  it('gives the console a field per key with type, default, value in force, source and description', async () => {
    const { config } = await setup();
    await config.set('abuse.signup_limit_per_hour', 7, 'ann', 'r', { scope: 'tenant', scopeId: TENANT });
    const fields = Object.fromEntries(config.describe({ tenantId: TENANT }).map((f) => [f.key, f]));
    expect(fields['abuse.signup_limit_per_hour']).toMatchObject({
      module: 'abuse',
      type: 'integer',
      nullable: false,
      default: 20,
      effective: 7,
      source: 'tenant',
      description: 'Most sign-ups from one address in one hour',
      scope: 'tenant',
      secret: false,
      bootOnly: false,
    });
    expect(fields['feed.mode']).toMatchObject({ type: 'enum', options: ['fast', 'safe'], source: 'default', effective: 'safe' });
    expect(fields['feed.banner']).toMatchObject({ type: 'string', nullable: true });
    expect(fields['feed.limits']).toMatchObject({ type: 'object', schema: { type: 'object' } });
    expect(fields['abuse.blocked_countries']).toMatchObject({ type: 'array' });
    expect(fields['worker.concurrency']).toMatchObject({ bootOnly: true });
    expect(fields['worker.api_key']).toMatchObject({ secret: true, default: REDACTED, effective: REDACTED });
  });
});

describe('ConfigService onWrite', () => {
  it('runs the hook in the transaction of a set and of a reset with the old and new values', async () => {
    const { config } = await setup();
    const seen: unknown[] = [];
    const onWrite = async (_tx: Db, change: unknown): Promise<void> => {
      seen.push(change);
    };
    await config.set('feed.mode', 'fast', 'ann', 'try', { onWrite });
    await config.reset('feed.mode', 'ann', 'undo', { onWrite });
    expect(seen).toEqual([
      { key: 'feed.mode', scope: 'global', scopeId: '', oldValue: undefined, newValue: 'fast', reset: false, actor: 'ann', reason: 'try' },
      { key: 'feed.mode', scope: 'global', scopeId: '', oldValue: 'fast', newValue: undefined, reset: true, actor: 'ann', reason: 'undo' },
    ]);
  });

  it('rolls the change and its audit row back when the hook throws', async () => {
    const { config } = await setup();
    const failing = async (): Promise<void> => {
      throw new Error('product audit insert failed');
    };
    expect(await errorOf(config.set('feed.mode', 'fast', 'ann', 'try', { onWrite: failing }))).toBeInstanceOf(Error);
    expect(config.get('feed.mode')).toBe('safe');
    expect(await config.history('feed.mode')).toEqual([]);
  });
});

describe('ConfigService custom scopes and precedence', () => {
  async function scoped(precedence?: string[]) {
    return setup({ registry: scopedRegistry, machineId: 'm1', scopes: CUSTOM_SCOPES, ...(precedence ? { precedence } : {}) });
  }

  it('reads with the order of config.precedence', async () => {
    const { config } = await scoped(PRECEDENCE);
    const key = 'proxy.timeout_ms';
    await config.set(key, 1100, 'ann', 'global');
    await config.set(key, 1200, 'ann', 'this machine', { scope: 'machine' });
    await config.set(key, 1300, 'ann', 'group', { scope: 'group', scopeId: 'g1' });
    await config.set(key, 1400, 'ann', 'account', { scope: 'account', scopeId: 'a1' });
    await config.set(key, 1500, 'ann', 'tenant', { scope: 'tenant', scopeId: TENANT });
    expect(config.precedence).toEqual(['account', 'group', 'machine', 'tenant', 'environment', 'global']);
    expect(config.forScope({ account: 'a1', group: 'g1' }).get(key)).toBe(1400);
    expect(config.forScope({ account: 'a2', group: 'g1' }).get(key)).toBe(1300);
    expect(config.forScope({ group: 'g2' }).get(key)).toBe(1200);
    expect(config.forScope({ tenant: TENANT }).get(key)).toBe(1200);
    await config.reset(key, 'ann', 'drop the machine row', { scope: 'machine' });
    expect(config.forScope({ tenant: TENANT, group: 'g1' }).get(key)).toBe(1300);
    expect(config.forScope({ tenant: TENANT }).get(key)).toBe(1500);
    expect(config.forScope({}).get(key)).toBe(1100);
  });

  it('puts the machine row first and the tenant row after the custom scopes by default', async () => {
    const { config } = await scoped();
    const key = 'proxy.timeout_ms';
    await config.set(key, 1300, 'ann', 'group', { scope: 'group', scopeId: 'g1' });
    await config.set(key, 1500, 'ann', 'tenant', { scope: 'tenant', scopeId: TENANT });
    expect(config.precedence).toEqual(['machine', 'account', 'group', 'tenant', 'environment', 'global']);
    expect(config.get(key, { tenantId: TENANT, scopeIds: { group: 'g1' } })).toBe(1300);
    expect(config.get(key, { tenantId: TENANT })).toBe(1500);
    await config.set(key, 1200, 'ann', 'this machine', { scope: 'machine' });
    expect(config.get(key, { tenantId: TENANT, scopeIds: { group: 'g1' } })).toBe(1200);
  });

  it('refuses a scope that the key does not take or the project does not have', async () => {
    const { config } = await scoped();
    expect(await errorOf(config.set('proxy.region', 'us', 'ann', 'r', { scope: 'account', scopeId: 'a1' }))).toMatchObject({ code: 'config.scope.denied' });
    expect(await errorOf(config.set('proxy.region', 'us', 'ann', 'r', { scope: 'region', scopeId: 'x' }))).toMatchObject({ code: 'config.scope.invalid' });
    expect(await errorOf(config.set('proxy.timeout_ms', 5, 'ann', 'r', { scope: 'account' }))).toMatchObject({ code: 'config.scope.invalid' });
    expect(() => config.forScope({ region: 'x' })).toThrow(expect.objectContaining({ code: 'config.scope.invalid' }));
  });

  it('throws config.scope.unknown when a key takes a scope that the config does not name', () => {
    expect(() => new ConfigService({ db: {} as Db, registry: scopedRegistry, machineId: 'm1', scopes: ['account'] })).toThrow(
      expect.objectContaining({ code: 'config.scope.unknown', context: { key: 'proxy.timeout_ms', scope: 'group' } }),
    );
  });

  it('ignores a stored row of a custom scope that the project does not have', async () => {
    const { db, config } = await scoped(PRECEDENCE);
    await insertRow(db, 'proxy.timeout_ms', '7', 'region', 'r1');
    await insertRow(db, 'proxy.timeout_ms', '8', 'account', 'a1');
    await config.refresh();
    expect(config.list().find((r) => r.key === 'proxy.timeout_ms')?.overrides.map((o) => o.scope)).toEqual(['account']);
    expect(config.forScope({ account: 'a1' }).getOrThrow('proxy.timeout_ms')).toBe(8);
  });
});

describe('ConfigService key families', () => {
  async function scoped() {
    return setup({ registry: scopedRegistry, machineId: 'm1', scopes: CUSTOM_SCOPES });
  }

  it('writes and reads member keys with the schema and default of the family', async () => {
    const { config } = await scoped();
    await config.set('proxy.share.webshare', 0.2, 'ann', 'less webshare');
    await config.set('proxy.share.webshare', 0.9, 'ann', 'pilot account', { scope: 'account', scopeId: 'a1' });
    expect(config.get('proxy.share.webshare')).toBe(0.2);
    expect(config.forScope({ account: 'a1' }).get('proxy.share.webshare')).toBe(0.9);
    expect(config.get('proxy.share.oxylabs')).toBe(0.5);
    expect(await errorOf(config.set('proxy.share.oxylabs', 2, 'ann', 'too much'))).toMatchObject({ code: 'config.value.invalid' });
    expect(await errorOf(config.set(SHARE_FAMILY, 0.1, 'ann', 'the pattern'))).toMatchObject({ code: 'config.family.key' });
  });

  it('lists and describes the family and each member key with a row', async () => {
    const { config } = await scoped();
    await config.set('proxy.share.webshare', 0.2, 'ann', 'less webshare');
    expect(config.list().map((r) => [r.key, r.value, r.source])).toEqual([
      ['proxy.region', 'eu', 'default'],
      [SHARE_FAMILY, 0.5, 'default'],
      ['proxy.share.webshare', 0.2, 'global'],
      ['proxy.timeout_ms', 1000, 'default'],
    ]);
    const fields = config.describe();
    expect(fields.find((f) => f.key === SHARE_FAMILY)).toMatchObject({ family: SHARE_FAMILY, scopes: ['account'], type: 'number', effective: 0.5 });
    expect(fields.find((f) => f.key === 'proxy.share.webshare')).toMatchObject({ family: SHARE_FAMILY, effective: 0.2, source: 'global' });
    expect(fields.find((f) => f.key === 'proxy.region')).not.toHaveProperty('family');
  });

  it('loads the member rows that another process wrote', async () => {
    const { db } = await scoped();
    await insertRow(db, 'proxy.share.webshare', '0.3');
    await insertRow(db, SHARE_FAMILY, '0.1');
    const other = new ConfigService({ db, registry: scopedRegistry, machineId: 'm2', refreshMs: 0, scopes: CUSTOM_SCOPES });
    await other.start();
    closers.push(() => other.stop());
    expect(other.get('proxy.share.webshare')).toBe(0.3);
    expect(other.get(SHARE_FAMILY)).toBe(0.5);
  });
});

describe('ConfigService compare-and-set', () => {
  it('fails with config.conflict when the row does not hold the expected value', async () => {
    const { config } = await setup();
    const key = 'abuse.signup_limit_per_hour';
    await config.set(key, 30, 'ann', 'first', { expected: NO_ROW });
    expect(await errorOf(config.set(key, 31, 'bob', 'late', { expected: NO_ROW }))).toMatchObject({ code: 'config.conflict', context: { key, scope: 'global', scopeId: '' } });
    expect(await errorOf(config.set(key, 31, 'bob', 'stale', { expected: 25 }))).toMatchObject({ code: 'config.conflict' });
    await config.set(key, 32, 'bob', 'current', { expected: 30 });
    expect(config.get(key)).toBe(32);
    expect((await config.history(key)).map((h) => [h.newValue, h.reason])).toEqual([
      [32, 'current'],
      [30, 'first'],
    ]);
  });

  it('fails a reset with config.conflict when the row does not hold the expected value', async () => {
    const { config } = await setup();
    const key = 'abuse.signup_limit_per_hour';
    await config.set(key, 30, 'ann', 'first');
    await config.set(key, 31, 'bob', 'another operator');
    expect(await errorOf(config.reset(key, 'ann', 'clear', { expected: 30 }))).toMatchObject({ code: 'config.conflict', context: { key, scope: 'global', scopeId: '' } });
    expect(await errorOf(config.reset(key, 'ann', 'clear', { expected: NO_ROW }))).toMatchObject({ code: 'config.conflict' });
    expect(config.get(key)).toBe(31);
    expect(await config.reset(key, 'ann', 'clear', { expected: 31.0 })).toBe(true);
    expect(await config.reset(key, 'ann', 'again', { expected: NO_ROW })).toBe(false);
    expect((await config.history(key)).map((h) => [h.newValue, h.reason])).toEqual([
      [undefined, 'clear'],
      [31, 'another operator'],
      [30, 'first'],
    ]);
  });

  it('compares the row of the target scope only', async () => {
    const { config } = await setup();
    const key = 'abuse.signup_limit_per_hour';
    await config.set(key, 30, 'ann', 'fleet');
    await config.set(key, 40, 'ann', 'tenant', { scope: 'tenant', scopeId: TENANT, expected: NO_ROW });
    expect(config.get(key, { tenantId: TENANT })).toBe(40);
  });
});
