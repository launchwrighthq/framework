import { DB } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, CONFIG, EVENTS, LOGGER, optionalPeer, provider } from '@launchwrighthq/kernel';
import { bootError } from '@launchwrighthq/kernel/errors';
import { SEALED_BOX } from '@launchwrighthq/secrets';
import { type ProxyConfig, proxyConfig } from './config.mts';
import { type BreakerStore, CacheBreakerStore } from './services/breaker.mts';
import { defaultClaimFilter } from './services/claim.mts';
import { ProxyPool } from './services/pool.mts';
import { PROXY, PROXY_CLAIM_FILTER } from './tokens.mts';

function proxyBootError(key: string, reason: string, envFile: string, cause?: unknown): BootError {
  return new BootError('proxy.boot', `Boot failed in module "proxy": key "${key}" ${reason}. Check ${envFile}.`, {
    ...(cause !== undefined ? { cause } : {}),
    context: { module: 'proxy', key, envFile },
  });
}

/**
 * A breaker store on the default cache driver when the `cache` module is installed and bound and
 * its driver keeps values. Undefined otherwise: the breaker then keeps its state in this process.
 */
async function cacheBreakerStore(app: App): Promise<BreakerStore | undefined> {
  const cache = await optionalPeer('@launchwrighthq/cache', () => import('@launchwrighthq/cache'));
  if (cache === undefined || !app.has(cache.CACHE)) return undefined;
  const driver = app.get(cache.CACHE).driver();
  return driver.supports('store') ? new CacheBreakerStore(driver) : undefined;
}

/**
 * Refuses the breaker state in process memory in a deployed environment: each replica
 * would trip its own breaker. The `kernel.allowLocalDrivers` entry `proxy.breaker.memory` accepts it.
 */
function checkBreakerStore(app: App, envFile: string): void {
  if (app.allowsDriver('proxy.breaker', 'memory')) return;
  throw bootError('kernel.driver.local', {
    module: 'proxy',
    key: 'cache.default',
    envFile,
    reason: `gives no shared store, so the circuit breaker of each profile keeps its state in the memory of one process in the deployed environment "${app.config.env ?? ''}". Add the cache module with a shared driver such as redis, or add "proxy.breaker.memory" to kernel.allowLocalDrivers`,
  });
}

/** Registers `proxy.sync` as a `queue` interval with a leader lock, when an inventory profile exists. */
async function registerSync(app: App, pool: ProxyPool, envFile: string): Promise<void> {
  const inventory = pool.inventoryProfiles();
  if (inventory.length === 0) return;
  const queue = await optionalPeer('@launchwrighthq/queue', () => import('@launchwrighthq/queue'));
  if (queue === undefined || !app.has(queue.INTERVALS)) {
    throw proxyBootError('proxy.sync', `needs the queue module, because profiles ${inventory.join(', ')} list exits; add the queue module`, envFile);
  }
  const log = app.get(LOGGER).child({ module: 'proxy' });
  app.get(queue.INTERVALS).every(
    'proxy.sync',
    pool.config.sync.everyMs,
    async () => {
      for (const r of await pool.sync()) log.info('proxy.sync', { ...r });
    },
    { atStart: true },
  );
}

/**
 * Binds PROXY, the exit pool on tables `proxy.exits`, `proxy.assignments` and `proxy.bans`, with
 * the proxy secrets sealed by the `secrets` sealed box, and `PROXY_CLAIM_FILTER` to
 * `defaultClaimFilter`. Boot builds every profile, so a bad field fails boot with its key. When the
 * `cache` module is installed, the breaker state moves to the cache, so every process on that
 * cache sees one state. Without it, a deployed environment fails
 * boot with `kernel.driver.local`. With an inventory profile, boot registers the `proxy.sync`
 * interval of the `queue` module.
 */
export const proxyProvider = provider({
  name: 'proxy',
  requires: ['kernel', 'db', 'secrets'],
  config: { section: 'proxy', schema: proxyConfig },
  register(app) {
    app.singleton(
      PROXY,
      (c) =>
        new ProxyPool(c.get(CONFIG).section<ProxyConfig>('proxy'), {
          db: c.get(DB),
          box: c.get(SEALED_BOX),
          clock: c.get(CLOCK),
          log: c.get(LOGGER).child({ module: 'proxy' }),
          container: c,
          claimFilter: c.get(PROXY_CLAIM_FILTER),
          events: c.get(EVENTS),
        }),
    );
    app.instance(PROXY_CLAIM_FILTER, defaultClaimFilter);
  },
  async boot(app) {
    const envFile = app.get(CONFIG).envFile;
    try {
      app.get(SEALED_BOX);
    } catch (cause) {
      throw proxyBootError('secrets.sealed.key', 'is not set, and the proxy pool seals each proxy secret with the secrets sealed box', envFile, cause);
    }
    const pool = app.get(PROXY);
    pool.profiles.check(envFile, app);
    const store = await cacheBreakerStore(app);
    if (store !== undefined) pool.breaker.useStore(store);
    else checkBreakerStore(app, envFile);
    await registerSync(app, pool, envFile);
  },
});
