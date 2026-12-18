import { ACCOUNT_FOLD_HOOKS, DB, type Db, type FoldHookRegistry, USER_DATA } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, type Container, provider } from '@launchwrighthq/kernel';
import { type StatsConfig, statsConfig } from './config.mts';
import type { StatsDriver } from './drivers/stats/contract.mts';
import { STATS_DRIVERS, StatsDriverManager } from './services/drivers.mts';
import { StatsEngine } from './services/engine.mts';
import { statsFoldHook, statsUserDataHook } from './services/hooks.mts';
import { queuePeer, type StatsQueuePeer } from './services/peers.mts';
import { SnapshotStore } from './services/snapshots.mts';
import { SNAPSHOTS, STAT_SOURCES, STATS } from './tokens.mts';

/** The schedules that this provider added per app, removed at the shutdown of that app. */
const unschedules = new WeakMap<App, Array<() => void>>();

const section = (c: Container): StatsConfig => c.get(CONFIG).section<StatsConfig>('stats');

/**
 * Binds `STATS` (with each source of `STAT_SOURCES`), `SNAPSHOTS` and `STATS_DRIVERS`. It needs
 * the `db` provider. Boot builds the default driver and every driver of `stats.drivers`, so a bad
 * driver name fails boot with the key named. When the app binds `ACCOUNT_FOLD_HOOKS` and
 * `USER_DATA`, boot registers the fold and erasure hooks of the person rows. With `queue`, boot
 * schedules the jobs `stats.run` and `stats.snapshots` on `stats.cron` and `stats.snapshotsCron`,
 * each one unless its cron is null.
 */
export const statsProvider = provider({
  name: 'stats',
  requires: ['kernel', 'db'],
  config: { section: 'stats', schema: statsConfig },
  register(app) {
    app.singleton(STATS_DRIVERS, (c) => new StatsDriverManager(section(c), c));
    app.singleton(STATS, (c) => {
      const cfg = section(c);
      const drivers = c.get(STATS_DRIVERS);
      const engine = new StatsEngine({ db: c.get(DB), clock: c.get(CLOCK), driver: (name) => drivers.driver(name), defaultDriver: cfg.driver, maxDimValues: cfg.maxDimValues });
      for (const source of c.has(STAT_SOURCES) ? c.get(STAT_SOURCES) : []) engine.register(source);
      return engine;
    });
    app.singleton(SNAPSHOTS, (c) => new SnapshotStore(c.get(DB), c.get(CLOCK)));
  },
  async boot(app) {
    app.get(STATS_DRIVERS).checkDrivers();
    app.get(STATS);
    app.get(SNAPSHOTS);
    bindHooks(app);
    await scheduleJobs(app, await queuePeer());
  },
  shutdown(app) {
    for (const off of unschedules.get(app) ?? []) off();
    unschedules.delete(app);
  },
});

/**
 * The drivers that hold person rows: the default driver and the driver of each registered
 * source. The list is read when a hook runs, so a source registered after boot counts.
 */
function heldBy(app: App): () => StatsDriver[] {
  return () => {
    const engine = app.get(STATS);
    return [app.get(STATS_DRIVERS).driver(), ...engine.sources().map((s) => engine.driverOf(s))];
  };
}

/** Registers the fold hook and the erasure hook when the app binds their registries. */
function bindHooks(app: App): void {
  if (app.has(ACCOUNT_FOLD_HOOKS)) (app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).register(statsFoldHook(heldBy(app)));
  if (app.has(USER_DATA)) app.get(USER_DATA).register(statsUserDataHook(heldBy(app)));
}

/** Schedules the run and snapshot jobs on their crons, when set and when the app has the queue. */
async function scheduleJobs(app: App, queue: StatsQueuePeer | undefined): Promise<void> {
  const cfg = section(app);
  if (queue === undefined || !app.has(queue.QUEUE) || (cfg.cron === null && cfg.snapshotsCron === null)) return;
  const offs: Array<() => void> = [];
  unschedules.set(app, offs);
  if (cfg.cron !== null) {
    const { statsRunJob } = await import('./jobs/run.job.mts');
    offs.push(queue.schedule('stats.run', cfg.cron, statsRunJob));
  }
  if (cfg.snapshotsCron !== null) {
    const { statsSnapshotsJob } = await import('./jobs/snapshots.job.mts');
    offs.push(queue.schedule('stats.snapshots', cfg.snapshotsCron, statsSnapshotsJob));
  }
}
