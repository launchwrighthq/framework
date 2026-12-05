import { CACHE } from '@launchwrighthq/cache';
import { ACCOUNT_FOLD_HOOKS, DB, type Db, type FoldHookRegistry } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, CONFIG, type Container, optionalPeer, provider } from '@launchwrighthq/kernel';
import { type AnalyticsConfig, analyticsConfig } from './config.mts';
import { AnalyticsService } from './services/analytics.mts';
import { analyticsFoldHook, type FoldHookOptions } from './services/fold.mts';
import { AdPixelManager } from './services/pixels.mts';
import { SnapshotStore } from './services/snapshots.mts';
import { RollupEngine } from './services/stats.mts';
import { AD_PIXELS, ANALYTICS, SNAPSHOTS, STATS } from './tokens.mts';

type Queue = typeof import('@launchwrighthq/queue');
/** A variable specifier, so a bundle that reaches this file does not pull the peer. */
const QUEUE_PACKAGE = '@launchwrighthq/queue';

/** The schedules that this provider added per app, removed at the shutdown of that app. */
const unschedules = new WeakMap<App, Array<() => void>>();

/**
 * Binds `ANALYTICS`, `AD_PIXELS`, `STATS` and `SNAPSHOTS`. It needs the `db` and `cache`
 * providers. Boot builds every pixel driver of `analytics.pixels`, so a missing driver key fails
 * boot with the key named. When `auth` binds `ACCOUNT_FOLD_HOOKS`, boot registers the fold hook of `analytics`
 * (job `analytics.fold` with `queue`). With `queue`, boot schedules the jobs `analytics.stats` and
 * `analytics.snapshots` on `analytics.stats.cron` and `analytics.stats.snapshotsCron` when set.
 */
export const analyticsProvider = provider({
  name: 'analytics',
  requires: ['kernel', 'db', 'cache'],
  config: { section: 'analytics', schema: analyticsConfig },
  register(app) {
    const cfg = (c: Container) => c.get(CONFIG).section<AnalyticsConfig>('analytics');
    app.singleton(AD_PIXELS, (c) => {
      const a = cfg(c);
      return new AdPixelManager(a.pixels, c, { cache: c.get(CACHE).driver(a.cache) });
    });
    app.singleton(ANALYTICS, (c) => {
      const a = cfg(c);
      const clock = c.get(CLOCK);
      return new AnalyticsService({ db: c.get(DB), cache: c.get(CACHE).driver(a.cache), pixels: c.get(AD_PIXELS), now: () => clock.now() }, a);
    });
    app.singleton(STATS, (c) => new RollupEngine(c.get(DB), c.get(CLOCK)));
    app.singleton(SNAPSHOTS, (c) => new SnapshotStore(c.get(DB), c.get(CLOCK)));
  },
  async boot(app) {
    const config = app.get(CONFIG);
    const name = config.section<AnalyticsConfig>('analytics').cache;
    try {
      app.get(CACHE).driver(name);
    } catch (cause) {
      const envFile = config.envFile;
      throw new BootError(
        'analytics.cache',
        `Boot failed in module "analytics": key "analytics.cache" names cache driver "${String(name)}", which the cache module cannot build. Check ${envFile}.`,
        { cause, context: { module: 'analytics', key: 'analytics.cache', envFile } },
      );
    }
    app.get(AD_PIXELS).checkDrivers();
    app.get(ANALYTICS);
    const queue = await optionalPeer<Queue>(QUEUE_PACKAGE, () => import(/* @vite-ignore */ QUEUE_PACKAGE) as Promise<Queue>);
    await bindFoldHook(app, queue);
    await scheduleStats(app, queue);
  },
  shutdown(app) {
    for (const off of unschedules.get(app) ?? []) off();
    unschedules.delete(app);
  },
});

/**
 * Registers the fold hook in `ACCOUNT_FOLD_HOOKS` of `db` when `auth` binds it. With the
 * `queue` module and its `QUEUE`, a merge queues job `analytics.fold` in its transaction. `queue`
 * is an optional peer, so a missing package is not an error.
 */
async function bindFoldHook(app: App, queue: Queue | undefined): Promise<void> {
  if (!app.has(ACCOUNT_FOLD_HOOKS)) return;
  const opts: FoldHookOptions = {};
  if (queue !== undefined && app.has(queue.QUEUE)) {
    const { foldJob } = await import('./jobs/fold.job.mts');
    opts.dispatch = (tx, payload) => app.get(queue.QUEUE).dispatch(foldJob, payload, { tx });
  }
  (app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).register(analyticsFoldHook(opts));
}

/** Schedules the rollup and snapshot jobs on their crons, when set and when the app has the queue. */
async function scheduleStats(app: App, queue: Queue | undefined): Promise<void> {
  const { stats } = app.get(CONFIG).section<AnalyticsConfig>('analytics');
  if (queue === undefined || !app.has(queue.QUEUE) || (stats.cron === null && stats.snapshotsCron === null)) return;
  const offs: Array<() => void> = [];
  unschedules.set(app, offs);
  if (stats.cron !== null) {
    const { statsJob } = await import('./jobs/stats.job.mts');
    offs.push(queue.schedule('analytics.stats', stats.cron, statsJob));
  }
  if (stats.snapshotsCron !== null) {
    const { snapshotsJob } = await import('./jobs/snapshots.job.mts');
    offs.push(queue.schedule('analytics.snapshots', stats.snapshotsCron, snapshotsJob));
  }
}
