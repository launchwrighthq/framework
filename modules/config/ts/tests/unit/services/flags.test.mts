import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { createApp, provider, z } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CONFIG_REGISTRY,
  type ConfigService,
  configProvider,
  configTables,
  defineConfigRegistry,
  defineFlag,
  defineFlags,
  exportConfigDocument,
  FLAGS,
  flagBucket,
  flagOn,
  mergeConfigRegistries,
} from '../../../src/index.mts';
import { createTestConfig } from '../../../src/testing/index.mts';
import { flagFixture, flagRegistry, subjects } from '../../support/flags.mts';
import { registry } from '../../support/registry.mts';
import { contractErrors, FIXTURES } from '../../support/paths.mts';

const KEY = 'feed.new_ranking';

describe('flag buckets', () => {
  it('is the first 4 bytes of sha256(key:subject) mod 10000', () => {
    // printf 'feed.new_ranking:user-0' | sha256sum  ->  e3f16581...  ->  0xe3f16581 % 10000 = 8193
    expect(flagBucket(KEY, 'user-0')).toBe(8193);
    expect(flagBucket(KEY, 'ünï-3-用户')).toBe(481);
  });

  it('matches flags.json, the fixture that the Python tests read', () => {
    const file = JSON.parse(readFileSync(join(FIXTURES, 'flags', 'rollout.json'), 'utf8')) as unknown;
    expect(file).toEqual(flagFixture());
  });

  it('gives the same answer to the same subject and turns on about the given share', () => {
    const value = { enabled: true, rollout: { by: 'user' as const, percent: 25 } };
    const first = subjects().map((id) => flagOn(KEY, value, { userId: id }));
    const again = subjects().map((id) => flagOn(KEY, value, { userId: id }));
    expect(again).toEqual(first);
    const on = first.filter(Boolean).length;
    expect(on).toBeGreaterThan(220);
    expect(on).toBeLessThan(280);
  });

  it('applies percent 0, percent 100, the switch, the allow list and a missing subject', () => {
    const all = subjects();
    expect(all.some((id) => flagOn(KEY, { enabled: true, rollout: { by: 'user', percent: 0 } }, { userId: id }))).toBe(false);
    expect(all.every((id) => flagOn(KEY, { enabled: true, rollout: { by: 'user', percent: 100 } }, { userId: id }))).toBe(true);
    expect(flagOn(KEY, { enabled: false }, { userId: 'u' })).toBe(false);
    expect(flagOn(KEY, { enabled: true }, {})).toBe(true);
    expect(flagOn(KEY, { enabled: false, rollout: { allow: ['u'] } }, { userId: 'u' })).toBe(false);
    const allow = { enabled: true, rollout: { allow: ['t-1', 'u-1'] } };
    expect(flagOn(KEY, allow, { userId: 'u-1', tenantId: 't-9' })).toBe(true);
    expect(flagOn(KEY, allow, { userId: 'u-9', tenantId: 't-1' })).toBe(true);
    expect(flagOn(KEY, allow, { userId: 'u-9', tenantId: 't-9' })).toBe(false);
    expect(flagOn(KEY, { enabled: true, rollout: { by: 'tenant', percent: 100 } }, { userId: 'u-1' })).toBe(false);
    const byTenant = { enabled: true, rollout: { by: 'tenant' as const, percent: 50 } };
    const tenant = all.find((id) => flagBucket(KEY, id) < 5000) as string;
    expect(flagOn(KEY, byTenant, { tenantId: tenant, userId: 'any' })).toBe(true);
  });
});

describe('defineFlag and defineFlags', () => {
  it('makes config keys with the flag mark, the summary, the scope and the default', () => {
    const beta = flagRegistry.entry('billing.beta');
    expect(beta).toMatchObject({ flag: true, scope: 'tenant', summary: 'The billing beta', default: { enabled: false } });
    expect(flagRegistry.entry(KEY).default).toEqual({ enabled: true, rollout: { by: 'user', percent: 25 } });
    expect(registry.entry('feed.mode').flag).toBe(false);
    const doc = exportConfigDocument(mergeConfigRegistries(registry, flagRegistry));
    expect(contractErrors(doc)).toBe('');
    expect(JSON.stringify(doc)).not.toContain('"flag"');
  });

  it('refuses a bad key, a duplicate, and a flag mark on a key whose default is not a flag value', () => {
    expect(() => defineFlag('nomodule', { default: true, summary: 's' })).toThrow(expect.objectContaining({ code: 'config.registry.key' }));
    const a = defineFlag('feed.a', { default: true, summary: 's' });
    expect(() => defineFlags(a, a)).toThrow(expect.objectContaining({ code: 'config.registry.duplicate' }));
    expect(() => defineFlags(a, defineFlag('feed.a.b', { default: true, summary: 's' }))).toThrow(expect.objectContaining({ code: 'config.registry.key' }));
    expect(() => defineFlag('feed.c', { default: true, summary: '' })).not.toThrow();
    expect(() => defineFlags(defineFlag('feed.c', { default: true, summary: '' }))).toThrow(expect.objectContaining({ code: 'config.registry.summary' }));
    expect(() => defineConfigRegistry(z.object({ feed: z.object({ x: z.boolean().describe('x').meta({ flag: true }) }) }), { feed: { x: true } })).toThrow(
      expect.objectContaining({ code: 'config.registry.flag' }),
    );
  });
});

describe('Flags on ConfigService', () => {
  let t: Awaited<ReturnType<typeof createTestConfig>>;
  let config: ConfigService;
  beforeEach(async () => {
    t = await createTestConfig(mergeConfigRegistries(registry, flagRegistry));
    config = t.config;
  });
  afterEach(async () => {
    await t.close();
  });

  it('reads the default, then the global and tenant rows, with audit and history', async () => {
    const flags = config.flags;
    expect(flags.keys()).toEqual(['billing.beta', 'feed.new_ranking', 'feed.pilot']);
    expect(flags.enabled('billing.beta', { userId: 'u', tenantId: 't1' })).toBe(false);
    await config.set('billing.beta', { enabled: true }, 'ann', 'beta for t1', { scope: 'tenant', scopeId: 't1' });
    expect(flags.enabled('billing.beta', { userId: 'u', tenantId: 't1' })).toBe(true);
    expect(flags.enabled('billing.beta', { userId: 'u', tenantId: 't2' })).toBe(false);
    await config.set('billing.beta', { enabled: true, rollout: { allow: ['t2'] } }, 'ann', 'beta for t2');
    expect(flags.enabled('billing.beta', { tenantId: 't2' })).toBe(true);
    expect(flags.enabled('billing.beta', { tenantId: 't3' })).toBe(false);
    expect(await config.history('billing.beta')).toHaveLength(2);

    expect(flags.enabled('feed.pilot', { userId: 'user-pro' })).toBe(true);
    expect(flags.enabled('feed.pilot', { userId: 'user-1' })).toBe(false);
    await config.set(KEY, { enabled: false }, 'ann', 'kill switch');
    expect(subjects().some((id) => flags.enabled(KEY, { userId: id }))).toBe(false);
    await config.reset(KEY, 'ann', 'back to the rollout');
    expect(flags.enabled(KEY, { userId: 'user-1' })).toBe(true);
    expect(flags.enabled(KEY, { userId: 'user-0' })).toBe(false);
  });

  it('refuses a value that is not a flag value, and a key that is not a flag', async () => {
    await expect(config.set(KEY, true, 'ann', 'r')).rejects.toMatchObject({ code: 'config.value.invalid' });
    await expect(config.set(KEY, { enabled: true, rollout: { by: 'user', percent: 101 } }, 'ann', 'r')).rejects.toMatchObject({ code: 'config.value.invalid' });
    await expect(config.set(KEY, { enabled: true, extra: 1 }, 'ann', 'r')).rejects.toMatchObject({ code: 'config.value.invalid' });
    expect(() => config.flags.enabled('feed.mode', {})).toThrow(expect.objectContaining({ code: 'config.flag.unknown' }));
    expect(() => config.flags.enabled('feed.nope', {})).toThrow(expect.objectContaining({ code: 'config.key.unknown' }));
  });

  it('gives type flag in describe()', () => {
    const field = config.describe().find((f) => f.key === KEY);
    expect(field).toMatchObject({ type: 'flag', nullable: false, default: { enabled: true, rollout: { by: 'user', percent: 25 } } });
    expect(config.describe().find((f) => f.key === 'feed.mode')?.type).toBe('enum');
  });

  it('turns an invalid stored flag value off', async () => {
    const { configOverrides } = await import('../../../src/schema.mts');
    await t.db.insert(configOverrides).values({ key: 'feed.pilot', scope: 'global', scopeId: '', value: { enabled: 'yes' }, updatedBy: 'sql', reason: 'bad row' });
    await config.refresh();
    expect(config.flags.enabled('feed.pilot', { userId: 'user-pro' })).toBe(false);
  });
});

describe('FLAGS token', () => {
  it('binds the flags of DYNAMIC_CONFIG', async () => {
    const app = createApp({
      providers: [
        dbProvider,
        provider({
          name: 'app',
          requires: ['db'],
          register(a) {
            a.instance(CONFIG_REGISTRY, flagRegistry);
          },
          async boot(a) {
            await createTables(a.get(DB), configTables);
          },
        }),
        configProvider,
      ],
      config: { db: { driver: 'pglite' }, config: { refreshMs: 0 } },
    });
    await app.boot();
    expect(app.get(FLAGS).enabled('feed.pilot', { tenantId: 'tenant-pilot' })).toBe(true);
    await app.shutdown();
  });
});
