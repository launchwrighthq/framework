import { type App, BootError, CONFIG, provider } from '@launchwrighthq/kernel';
import { type CacheConfig, cacheConfig } from './config.mts';
import { databaseConfig } from './drivers/cache/database.mts';
import { CacheManager } from './services/manager.mts';
import { queuePeer } from './services/peers.mts';
import { CACHE } from './tokens.mts';

/** The schedule name of job `cache.sweep`. */
const SWEEP_SCHEDULE = 'cache.sweep';

/** The release of the sweep schedule of each app, so a shutdown drops only its own. */
const sweepReleases = new WeakMap<App, () => void>();

/**
 * Schedules job `cache.sweep` when the `database` driver is configured and the app has the `queue`
 * module. `queue` is an optional peer, so a missing package is not an error: the expired rows then
 * stay until a project calls `sweepExpired` itself.
 */
async function scheduleSweep(app: App, cfg: CacheConfig): Promise<void> {
  if (cfg.default !== 'database' && !Object.hasOwn(cfg.drivers, 'database')) return;
  const queue = await queuePeer();
  if (queue === undefined || !app.has(queue.QUEUE)) return;
  const { sweepJob } = await import('./jobs/sweep.job.mts');
  const { sweepCron } = databaseConfig.parse(cfg.drivers['database'] ?? {});
  try {
    sweepReleases.set(app, queue.schedule(SWEEP_SCHEDULE, sweepCron, sweepJob));
  } catch (cause) {
    const envFile = app.get(CONFIG).envFile;
    const key = 'cache.drivers.database.sweepCron';
    throw new BootError('cache.boot', `Boot failed in module "cache": key "${key}" is not a valid cron ("${sweepCron}"). Check ${envFile}.`, {
      cause,
      context: { module: 'cache', key, envFile },
    });
  }
}

/**
 * Binds CACHE. Boot builds every configured driver, so a missing key fails before the first call.
 * With the `database` driver and the `queue` module, boot also schedules job `cache.sweep`.
 */
export const cacheProvider = provider({
  name: 'cache',
  requires: ['kernel'],
  config: { section: 'cache', schema: cacheConfig },
  register(app) {
    app.singleton(CACHE, (c) => new CacheManager(c.get(CONFIG).section<CacheConfig>('cache'), c));
  },
  async boot(app) {
    app.get(CACHE).checkDrivers();
    await scheduleSweep(app, app.get(CONFIG).section<CacheConfig>('cache'));
  },
  async shutdown(app) {
    sweepReleases.get(app)?.();
    sweepReleases.delete(app);
    await app.get(CACHE).close();
  },
});
