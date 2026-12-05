import { DB } from '@launchwrighthq/db';
import { MemoryRateStore, RATE_POLICIES, RATE_STORE } from '@launchwrighthq/http';
import { type App, BootError, CLOCK, CONFIG, type Container, EVENTS, LOGGER, optionalPeer, provider } from '@launchwrighthq/kernel';
import { type RatelimitConfig, ratelimitConfig, withStoreDefault } from './config.mts';
import type { RateStoreDriver } from './drivers/store/contract.mts';
import { RateLimiter } from './services/limiter.mts';
import { Quotas } from './services/quotas.mts';
import { DefaultStoreRates } from './services/rate-store.mts';
import { RateStoreManager } from './services/stores.mts';
import { QUOTAS, RATE_STORES, RATELIMIT } from './tokens.mts';

/** The config section with `store` resolved: `database` when `db` is bound, else `memory`. */
export const cfgOf = (c: Container): RatelimitConfig & { store: string } => withStoreDefault(c.get(CONFIG).section<RatelimitConfig>('ratelimit'), c.has(DB));

/** The default store, then the store of each policy that names one. */
export function storeNames(cfg: RatelimitConfig & { store: string }): string[] {
  return [cfg.store, ...Object.values(cfg.policies).flatMap((p) => ('store' in p && typeof p.store === 'string' ? [p.store] : []))];
}

/** The stores in use that keep expired buckets until a sweep: those with `sweep`. */
export function sweptStores(c: Container, cfg: RatelimitConfig & { store: string }): RateStoreDriver[] {
  return c.get(RATE_STORES).swept(storeNames(cfg));
}

/** The release of the sweep schedule of each app, so a shutdown drops only its own. */
const sweepReleases = new WeakMap<App, () => void>();

/** True when config `ratelimit.quotas` holds a quota. */
export function usesQuotas(cfg: RatelimitConfig): boolean {
  return Object.keys(cfg.quotas).length > 0;
}

/** Names `ratelimit.store` in a boot error of the default store. The kernel manager names `ratelimit.default`. */
function storeKey(err: unknown): unknown {
  if (!(err instanceof BootError) || err.context.key !== 'ratelimit.default') return err;
  return new BootError(err.code, err.message.replace('"ratelimit.default"', '"ratelimit.store"'), { cause: err.cause, context: { ...err.context, key: 'ratelimit.store' } });
}

/**
 * Schedules `ratelimit.sweep` when a store in use has `sweep` or the config holds a quota, and the
 * `queue` package is installed and bound. `queue` is an optional peer.
 */
async function scheduleSweep(app: App, cfg: RatelimitConfig & { store: string }): Promise<void> {
  if (!cfg.sweep.enabled || !(sweptStores(app, cfg).length > 0 || usesQuotas(cfg))) return;
  const queue = await optionalPeer('@launchwrighthq/queue', () => import('@launchwrighthq/queue'));
  if (queue === undefined || !app.has(queue.QUEUE)) return;
  const { sweepJob, SWEEP } = await import('./jobs/sweep.job.mts');
  try {
    sweepReleases.set(app, queue.schedule(SWEEP, cfg.sweep.cron, sweepJob));
  } catch (cause) {
    const envFile = app.get(CONFIG).envFile;
    throw new BootError('ratelimit.boot', `Boot failed in module "ratelimit": key "ratelimit.sweep.cron" is not a valid cron ("${cfg.sweep.cron}"). Check ${envFile}.`, {
      cause,
      context: { module: 'ratelimit', key: 'ratelimit.sweep.cron', envFile },
    });
  }
}

/**
 * Gives the limiter the reader of dynamic config when the `config` package is installed and
 * `DYNAMIC_CONFIG` is bound, so a policy with `dynamic` keys reads its limit on each take. A
 * reader that the project set with `useSettings` before boot stays. `config` is an optional peer.
 */
async function bindDynamicConfig(app: App): Promise<void> {
  const config = await optionalPeer('@launchwrighthq/config', () => import('@launchwrighthq/config'));
  if (config === undefined || !app.has(config.DYNAMIC_CONFIG)) return;
  const dynamic = app.get(config.DYNAMIC_CONFIG);
  app.get(RATELIMIT).useSettings((key) => dynamic.get(key));
  if (usesQuotas(cfgOf(app))) app.get(QUOTAS).useSettings((key) => dynamic.get(key));
}

/**
 * Replaces the `MemoryRateStore` that the `http` provider binds as `RATE_STORE` with the default
 * store of the module. A `RATE_STORE` that the project bound stays.
 */
function bindHttpRateStore(app: App): void {
  if (app.has(RATE_STORE) && !(app.get(RATE_STORE) instanceof MemoryRateStore)) return;
  app.instance(RATE_STORE, new DefaultStoreRates(app.get(RATE_STORES)));
}

/**
 * Binds `RATELIMIT` and `RATE_STORES`, and binds `RATE_POLICIES` of `http` to the same limiter, so
 * a route `rateLimit: '<policy>'` and the `api`, `auth` and `abuse` modules use the named policies.
 * Boot builds every configured store, checks that each policy's store runs its algorithm, binds
 * `RATE_STORE` of `http` to the default store, and schedules the sweeper of the `database` store
 * when `queue` is installed.
 */
export const ratelimitProvider = provider({
  name: 'ratelimit',
  requires: ['kernel'],
  config: { section: 'ratelimit', schema: ratelimitConfig },
  register(app) {
    app.singleton(RATE_STORES, (c) => {
      const cfg = cfgOf(c);
      return new RateStoreManager({ default: cfg.store, drivers: cfg.drivers }, c);
    });
    app.singleton(RATELIMIT, (c) => new RateLimiter(cfgOf(c), c.get(RATE_STORES), { log: c.get(LOGGER).child({ module: 'ratelimit' }), clock: c.get(CLOCK) }));
    app.singleton(RATE_POLICIES, (c) => c.get(RATELIMIT));
    app.singleton(QUOTAS, (c) => new Quotas(cfgOf(c), c.get(DB), { clock: c.get(CLOCK), events: c.get(EVENTS) }));
  },
  async boot(app) {
    const cfg = cfgOf(app);
    try {
      app.get(RATE_STORES).checkDrivers();
    } catch (err) {
      throw storeKey(err);
    }
    const limiter = app.get(RATELIMIT);
    limiter.check(app.get(CONFIG).envFile);
    await bindDynamicConfig(app);
    limiter.checkDynamic(app.get(CONFIG).envFile);
    if (usesQuotas(cfg)) app.get(QUOTAS).check(app.get(CONFIG).envFile);
    bindHttpRateStore(app);
    await scheduleSweep(app, cfg);
  },
  async shutdown(app) {
    sweepReleases.get(app)?.();
    sweepReleases.delete(app);
    if (app.has(RATE_STORES)) await app.get(RATE_STORES).close();
  },
});
