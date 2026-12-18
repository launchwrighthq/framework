import { ACCOUNT_FOLD_HOOKS, dbProvider, FoldHookRegistry, USER_DATA, UserDataHookRegistry } from '@launchwrighthq/db';
import { type App, BootError, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { statsConfig } from '../../src/config.mts';
import { PostgresStatsDriver } from '../../src/drivers/stats/postgres.mts';
import { statsProvider } from '../../src/provider.mts';
import { STATS_DRIVERS } from '../../src/services/drivers.mts';
import { StatsEngine } from '../../src/services/engine.mts';
import { SnapshotStore } from '../../src/services/snapshots.mts';
import { SNAPSHOTS, STATS } from '../../src/tokens.mts';

const silent = jsonLogger({ write: () => undefined });

/** Apps that a test booted; `afterEach` stops each one. */
const booted: App[] = [];
afterEach(async () => {
  for (const app of booted.splice(0)) await app.shutdown();
});

async function boot(stats: Record<string, unknown> = {}, extra: ReturnType<typeof provider>[] = []): Promise<App> {
  const app = createApp({ providers: [dbProvider, ...extra, statsProvider], config: { db: { driver: 'pglite' }, stats }, env: 'local', logger: silent });
  await app.boot();
  booted.push(app);
  return app;
}

async function bootWithQueue(stats: Record<string, unknown>): Promise<App> {
  return boot(stats, [queueProvider]);
}

const statsSchedules = () => registeredSchedules().filter((s) => s.name.startsWith('stats.')).map((s) => [s.name, s.cron]);

describe('statsProvider', () => {
  it('binds the engine, the snapshot store and the default postgres driver', async () => {
    const app = await boot();
    expect(app.get(STATS)).toBeInstanceOf(StatsEngine);
    expect(app.get(SNAPSHOTS)).toBeInstanceOf(SnapshotStore);
    expect(app.get(STATS_DRIVERS).driver()).toBeInstanceOf(PostgresStatsDriver);
    expect(app.bindings().find((b) => b.token === 'stats')).toMatchObject({ boundBy: 'stats', lifetime: 'singleton' });
  });

  it('schedules both jobs on the default crons with the queue', async () => {
    const defaults = statsConfig.parse({});
    await bootWithQueue({});
    expect(statsSchedules()).toEqual([
      ['stats.run', defaults.cron],
      ['stats.snapshots', defaults.snapshotsCron],
    ]);
  });

  it('schedules no job when both crons are null', async () => {
    await bootWithQueue({ cron: null, snapshotsCron: null });
    expect(statsSchedules()).toEqual([]);
  });

  it('removes the schedules when the app shuts down', async () => {
    const app = await bootWithQueue({ cron: '3 * * * *' });
    booted.splice(booted.indexOf(app), 1);
    await app.shutdown();
    expect(statsSchedules()).toEqual([]);
  });

  it('fails boot with the key of an unknown driver name', async () => {
    const err = await boot({ driver: 'nope' }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect(err).toMatchObject({ code: 'stats.driver.unknown', context: { module: 'stats', key: 'stats.driver', envFile: '.env.local' } });
  });

  it('registers the fold and erasure hooks when the app binds their registries', async () => {
    const folds = new FoldHookRegistry();
    const erasures = new UserDataHookRegistry();
    const auth = provider({
      name: 'auth-hooks',
      register(app) {
        app.instance(ACCOUNT_FOLD_HOOKS, folds);
        app.instance(USER_DATA, erasures);
      },
    });
    await boot({}, [auth]);
    expect(folds.list().map((h) => h.module)).toEqual(['stats']);
    expect(erasures.list().map((h) => h.module)).toEqual(['stats']);
  });
});
