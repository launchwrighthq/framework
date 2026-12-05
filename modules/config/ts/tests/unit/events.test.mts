// The `config.changed` event: written through the queue outbox in the transaction of each change.
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { OUTBOX, outboxEvents, queueProvider, queueTables } from '@launchwrighthq/queue';
import { asc } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONFIG_REGISTRY,
  type ConfigChangedPayload,
  configAudit,
  configChanged,
  configOverrides,
  configProvider,
  configTables,
  DYNAMIC_CONFIG,
  mergeConfigRegistries,
} from '../../src/index.mts';
import { createTestConfig } from '../../src/testing/index.mts';
import { flagRegistry } from '../support/flags.mts';
import { registry } from '../support/registry.mts';

const TENANT = '0190a5b0-0000-7000-8000-000000000001';
const QUEUE_OFF = { outbox: { relay: false }, retention: { enabled: false }, metrics: { enabled: false } };

function appWith(queue: boolean): App {
  return createApp({
    providers: [
      dbProvider,
      provider({
        name: 'app',
        requires: ['db'],
        register(a) {
          a.instance(CONFIG_REGISTRY, mergeConfigRegistries(registry, flagRegistry));
        },
        async boot(a) {
          await createTables(a.get(DB), [...configTables, ...(queue ? queueTables : [])]);
        },
      }),
      ...(queue ? [queueProvider] : []),
      configProvider,
    ],
    config: { db: { driver: 'pglite' }, config: { refreshMs: 0 }, queue: QUEUE_OFF },
  });
}

let app: App | undefined;
afterEach(async () => {
  await app?.shutdown();
  app = undefined;
});

describe('config.changed through the queue outbox', () => {
  it('writes one event per set and reset, with the tenant of a tenant row, and the relay delivers it', async () => {
    app = appWith(true);
    await app.boot();
    const config = app.get(DYNAMIC_CONFIG);
    await config.set('feed.mode', 'fast', 'ann', 'try fast');
    await config.set('abuse.signup_limit_per_hour', 5, 'ann', 'pilot', { scope: 'tenant', scopeId: TENANT });
    await config.set('feed.new_ranking', { enabled: false }, 'bob', 'kill switch');
    await config.reset('feed.mode', 'ann', 'back');
    expect(await config.reset('feed.mode', 'ann', 'no row')).toBe(false);
    await config.set('abuse.signup_limit_per_hour', 6, 'ann', 'not a uuid', { scope: 'tenant', scopeId: 'legacy-t2' });

    const rows = await app.get(DB).select().from(outboxEvents).orderBy(asc(outboxEvents.occurredAt), asc(outboxEvents.id));
    expect(rows.map((r) => [r.name, r.tenantId, r.actor])).toEqual([
      ['config.changed', null, { type: 'admin', id: 'ann' }],
      ['config.changed', TENANT, { type: 'admin', id: 'ann' }],
      ['config.changed', null, { type: 'admin', id: 'bob' }],
      ['config.changed', null, { type: 'admin', id: 'ann' }],
      ['config.changed', null, { type: 'admin', id: 'ann' }],
    ]);
    expect(rows.map((r) => r.payload)).toEqual([
      { key: 'feed.mode', scope: 'global', scopeId: '', reset: false, value: 'fast', flag: false, actor: 'ann', reason: 'try fast' },
      { key: 'abuse.signup_limit_per_hour', scope: 'tenant', scopeId: TENANT, reset: false, value: 5, flag: false, actor: 'ann', reason: 'pilot' },
      { key: 'feed.new_ranking', scope: 'global', scopeId: '', reset: false, value: { enabled: false }, flag: true, actor: 'bob', reason: 'kill switch' },
      { key: 'feed.mode', scope: 'global', scopeId: '', reset: true, flag: false, actor: 'ann', reason: 'back' },
      { key: 'abuse.signup_limit_per_hour', scope: 'tenant', scopeId: 'legacy-t2', reset: false, value: 6, flag: false, actor: 'ann', reason: 'not a uuid' },
    ]);

    const seen: ConfigChangedPayload[] = [];
    app.events.on(configChanged, (payload) => {
      seen.push(payload);
    });
    expect(await app.get(OUTBOX).relay()).toBe(5);
    expect(seen.map((p) => p.key)).toEqual(['feed.mode', 'abuse.signup_limit_per_hour', 'feed.new_ranking', 'feed.mode', 'abuse.signup_limit_per_hour']);
  });

  it('writes no event and no error when the queue module is not in the app', async () => {
    app = appWith(false);
    await app.boot();
    await app.get(DYNAMIC_CONFIG).set('feed.mode', 'fast', 'ann', 'no queue');
    expect(app.get(DYNAMIC_CONFIG).get('feed.mode')).toBe('fast');
  });

  it('rolls the change back when the event cannot be written', async () => {
    const t = await createTestConfig(registry, {
      changeEvents: async () => {
        throw new Error('outbox down');
      },
    });
    try {
      await expect(t.config.set('feed.mode', 'fast', 'ann', 'r')).rejects.toThrow('outbox down');
      expect(await t.db.select().from(configOverrides)).toEqual([]);
      expect(await t.db.select().from(configAudit)).toEqual([]);
      expect(t.config.get('feed.mode')).toBe('safe');
    } finally {
      await t.close();
    }
  });
});
