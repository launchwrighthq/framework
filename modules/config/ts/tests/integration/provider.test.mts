// Two app instances on one Postgres database: a change and a flag flip reach both, and the
// `config.changed` event of each change is on the outbox. Each test boots two apps on empty tables.
import { dbProvider } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { OUTBOX, outboxEvents, queueProvider, queueTables } from '@launchwrighthq/queue';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG_REGISTRY, type ConfigChangedPayload, configChanged, configProvider, configTables, DYNAMIC_CONFIG, FLAGS, mergeConfigRegistries } from '../../src/index.mts';
import { flagRegistry, subjects } from '../support/flags.mts';
import { registry } from '../support/registry.mts';

const { db: admin, url } = await committedDb({ tables: [...configTables, ...queueTables] });
let apps: [App, App];

function instance(machineId: string): App {
  return createApp({
    providers: [
      dbProvider,
      provider({
        name: 'app',
        register(a) {
          a.instance(CONFIG_REGISTRY, mergeConfigRegistries(registry, flagRegistry));
        },
      }),
      queueProvider,
      configProvider,
    ],
    config: {
      db: { driver: 'pg', url },
      config: { machineId, refreshMs: 0, listen: true },
      queue: { outbox: { relay: false }, retention: { enabled: false }, metrics: { enabled: false } },
    },
  });
}

/** Resolves with the changed keys at the next subscriber call of `app` for `keys`. */
function nextChange(app: App, keys: string[]): Promise<string[]> {
  return new Promise((resolve) => {
    const off = app.get(DYNAMIC_CONFIG).subscribe(keys, (changed) => {
      off();
      resolve(changed);
    });
  });
}

/** Sets `key` on `on` and waits until both apps saw the change. */
async function setOnBoth(on: App, key: string, value: unknown, reason: string): Promise<void> {
  const seen = apps.map((app) => nextChange(app, [key]));
  await on.get(DYNAMIC_CONFIG).set(key, value, 'ann', reason);
  await Promise.all(seen);
}

describe('two app instances on one Postgres database', () => {
  beforeEach(async () => {
    const a = instance('a');
    const b = instance('b');
    apps = [a, b];
    await a.boot();
    await b.boot();
  });

  afterEach(async () => {
    for (const app of apps) await app.shutdown();
  });

  it('a set on one instance fires subscribe on both and changes the value on both', async () => {
    const [a, b] = apps;
    const onA = nextChange(a, ['feed.mode']);
    const onB = nextChange(b, ['feed.mode']);
    await a.get(DYNAMIC_CONFIG).set('feed.mode', 'fast', 'ann', 'live test');
    expect(await onA).toEqual(['feed.mode']);
    expect(await onB).toEqual(['feed.mode']);
    expect(a.get(DYNAMIC_CONFIG).get('feed.mode')).toBe('fast');
    expect(b.get(DYNAMIC_CONFIG).get('feed.mode')).toBe('fast');
  });

  it('a flag flip on one instance reaches both, with the same rollout answer per user', async () => {
    const [a, b] = apps;
    const users = subjects();
    const answers = (app: App) => users.map((id) => app.get(FLAGS).enabled('feed.new_ranking', { userId: id }));
    const before = answers(a);
    expect(answers(b)).toEqual(before);
    expect(before.filter(Boolean).length).toBe(264);

    const offA = nextChange(a, ['feed.new_ranking']);
    const offB = nextChange(b, ['feed.new_ranking']);
    await b.get(DYNAMIC_CONFIG).set('feed.new_ranking', { enabled: false }, 'ann', 'kill switch');
    await Promise.all([offA, offB]);
    expect(answers(a).some(Boolean)).toBe(false);
    expect(answers(b).some(Boolean)).toBe(false);

    const onA = nextChange(a, ['feed.new_ranking']);
    const onB = nextChange(b, ['feed.new_ranking']);
    await a.get(DYNAMIC_CONFIG).set('feed.new_ranking', { enabled: true, rollout: { by: 'user', percent: 50 } }, 'ann', 'half');
    await Promise.all([onA, onB]);
    const half = answers(a);
    expect(answers(b)).toEqual(half);
    expect(half.filter(Boolean).length).toBeGreaterThan(450);
    expect(half.filter(Boolean).length).toBeLessThan(550);
    expect(before.every((on, i) => !on || half[i])).toBe(true);
  });

  it('writes each change as a config.changed event that the other instance relays', async () => {
    const [a, b] = apps;
    await setOnBoth(a, 'feed.mode', 'fast', 'live test');
    await setOnBoth(b, 'feed.new_ranking', { enabled: false }, 'kill switch');
    await setOnBoth(a, 'feed.new_ranking', { enabled: true, rollout: { by: 'user', percent: 50 } }, 'half');
    const rows = await admin.select({ payload: outboxEvents.payload }).from(outboxEvents).orderBy(asc(outboxEvents.occurredAt), asc(outboxEvents.id));
    expect(rows.map((r) => (r.payload as ConfigChangedPayload).key)).toEqual(['feed.mode', 'feed.new_ranking', 'feed.new_ranking']);
    const seen: ConfigChangedPayload[] = [];
    b.events.on(configChanged, (payload) => {
      seen.push(payload);
    });
    expect(await b.get(OUTBOX).relay()).toBe(3);
    expect(seen.map((p) => [p.key, p.flag, p.reason])).toEqual([
      ['feed.mode', false, 'live test'],
      ['feed.new_ranking', true, 'kill switch'],
      ['feed.new_ranking', true, 'half'],
    ]);
  });
});
