import { CACHE } from '@launchwrighthq/cache';
import { ACCOUNT_FOLD_HOOKS, DB, type Db, type FoldHookRegistry } from '@launchwrighthq/db';
import { HTTP_MODULE_ROUTES } from '@launchwrighthq/http';
import { type App, BootError, CLOCK, CONFIG, type Container, messageOf, type ObservePeer, optionalPeer, provider } from '@launchwrighthq/kernel';
import { type AnalyticsConfig, analyticsConfig } from './config.mts';
import { ga4Tags } from './ga4/config.mts';
import { addGa4SettingsPart } from './ga4/services/client-part.mts';
import { ga4CollectRoutes } from './http/ga4-collect.mts';
import type { Ga4SendJob } from './jobs/ga4-send.job.mts';
import { Ga4Service, type Ga4ServiceDeps } from './services/ga4.mts';
import { Ga4DriverManager } from './services/ga4-drivers.mts';
import { checkGa4Routing } from './services/ga4-routing.mts';
import { AnalyticsService } from './services/analytics.mts';
import { analyticsFoldHook, type FoldHookOptions } from './services/fold.mts';
import { type AnalyticsQueuePeer, queuePeer } from './services/peers.mts';
import { AdPixelManager } from './services/pixels.mts';
import { SnapshotStore } from './services/snapshots.mts';
import { RollupEngine } from './services/stats.mts';
import { AD_PIXELS, ANALYTICS, GA4, SNAPSHOTS, STATS } from './tokens.mts';

type JobPayload = Parameters<Ga4SendJob['handle']>[0];
const OBSERVE_PEER = '@launchwrighthq/observe';

/** The schedules that this provider added per app, removed at the shutdown of that app. */
const unschedules = new WeakMap<App, Array<() => void>>();

/**
 * Binds `ANALYTICS`, `AD_PIXELS`, `STATS`, `SNAPSHOTS` and `GA4`. It needs the `db` and `cache`
 * providers. Boot builds every pixel driver of `analytics.pixels`, so a missing driver key fails
 * boot with the key named. When `auth` binds `ACCOUNT_FOLD_HOOKS`, boot registers the fold hook of `analytics`
 * (job `analytics.fold` with `queue`). With `queue`, boot schedules the jobs `analytics.stats` and
 * `analytics.snapshots` on `analytics.stats.cron` and `analytics.stats.snapshotsCron` when set.
 * Register adds the public GA4 settings to the client settings parts. Boot checks the GA4 routing
 * and, outside `client` mode with a GA4 tag, the ga4 drivers, and mounts the collect route.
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
    app.singleton(GA4, (c) => ga4Service(c, new Ga4DriverManager(cfg(c).ga4, c)));
    addGa4SettingsPart(app, cfg(app).ga4);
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
    const queue = await queuePeer();
    await bindFoldHook(app, queue);
    await scheduleStats(app, queue);
    await bootGa4(app, queue);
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
async function bindFoldHook(app: App, queue: AnalyticsQueuePeer | undefined): Promise<void> {
  if (!app.has(ACCOUNT_FOLD_HOOKS)) return;
  const opts: FoldHookOptions = {};
  if (queue !== undefined && app.has(queue.QUEUE)) {
    const { foldJob } = await import('./jobs/fold.job.mts');
    queue.job(foldJob);
    opts.dispatch = (tx, payload) => app.get(queue.QUEUE).dispatch(foldJob, payload, { tx });
  }
  (app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).register(analyticsFoldHook(opts));
}

/** Schedules the rollup and snapshot jobs on their crons, when set and when the app has the queue. */
async function scheduleStats(app: App, queue: AnalyticsQueuePeer | undefined): Promise<void> {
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

/** The GA4 service over `drivers`. `analytics.ga4.validate` absent: validate when the env is `local` or `test`. */
function ga4Service(c: Container, drivers: Ga4DriverManager, extra: Pick<Ga4ServiceDeps, 'dispatch' | 'onSkip'> = {}): Ga4Service {
  const config = c.get(CONFIG);
  const ga4 = config.section<AnalyticsConfig>('analytics').ga4;
  const clock = c.get(CLOCK);
  const validate = ga4.validate ?? (config.env === 'local' || config.env === 'test');
  return new Ga4Service({ config: ga4, drivers, now: () => clock.now(), validate, ...extra });
}

/** Counts `analytics_ga4_skipped_total{reason}` in the `observe` metrics, when the app has them. */
async function skipCounter(app: App): Promise<Ga4ServiceDeps['onSkip']> {
  const observe = await optionalPeer<ObservePeer>(OBSERVE_PEER, () => import(/* @vite-ignore */ OBSERVE_PEER));
  if (observe === undefined || !app.has(observe.METRICS)) return undefined;
  const metrics = app.get(observe.METRICS);
  return (reason) => metrics.driver().counter('analytics_ga4_skipped_total', 1, { reason });
}

/**
 * Refuses a server `via` in `client` mode with `analytics.ga4.via`. Outside `client` mode with a
 * GA4 tag, it builds the ga4 drivers, binds `GA4` with the queue delivery (job
 * `analytics.ga4.send`) when the app has the queue, and adds the collect route to
 * `HTTP_MODULE_ROUTES` when the app has the `http` provider.
 */
async function bootGa4(app: App, queue: AnalyticsQueuePeer | undefined): Promise<void> {
  const config = app.get(CONFIG);
  const ga4 = config.section<AnalyticsConfig>('analytics').ga4;
  try {
    checkGa4Routing(ga4);
  } catch (cause) {
    const envFile = config.envFile;
    throw new BootError('analytics.ga4.via', `Boot failed in module "analytics": ${messageOf(cause)}`, { cause, context: { module: 'analytics', key: 'analytics.ga4.mode', envFile } });
  }
  if (ga4.mode === 'client' || ga4Tags(ga4).length === 0) return;
  const drivers = new Ga4DriverManager(ga4, app);
  drivers.checkDrivers();
  const extra: Pick<Ga4ServiceDeps, 'dispatch' | 'onSkip'> = {};
  if (queue !== undefined && app.has(queue.QUEUE)) {
    const { ga4SendJob } = await import('./jobs/ga4-send.job.mts');
    const def = queue.job(ga4SendJob(queue.PermanentJobError));
    // The body is a checked MpBody; the job schema reads it as a loose object.
    extra.dispatch = (payload, tx) => app.get(queue.QUEUE).dispatch(def, payload as unknown as JobPayload, tx === undefined ? {} : { tx });
  }
  const onSkip = await skipCounter(app);
  if (onSkip !== undefined) extra.onSkip = onSkip;
  const service = ga4Service(app, drivers, extra);
  if (ga4.mode === 'server' && service.sendingTags().length === 0) {
    const envFile = config.envFile;
    throw new BootError(
      'analytics.ga4.secret',
      `Boot failed in module "analytics": analytics.ga4.mode is "server" and no ga4 tag has an API secret, so every event would drop. Map GA4_API_SECRET to analytics.ga4.drivers.<driver>.apiSecret, or set analytics.ga4.tags.<name>.apiSecret. Check ${envFile}.`,
      { context: { module: 'analytics', key: 'analytics.ga4.tags', envFile } },
    );
  }
  app.instance(GA4, service);
  if (app.has(HTTP_MODULE_ROUTES)) app.instance(HTTP_MODULE_ROUTES, [...app.get(HTTP_MODULE_ROUTES), ga4CollectRoutes(ga4)]);
}
