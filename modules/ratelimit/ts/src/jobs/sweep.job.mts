// The sweeper of the rate stores that keep expired buckets, such as the `database` store. The
// provider imports this file only when the `queue` package is installed, so `queue` stays an
// optional peer.
import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { job, leader } from '@launchwrighthq/queue';
import { cfgOf, sweptStores, usesQuotas } from '../provider.mts';
import { QUOTAS } from '../tokens.mts';

/** The name of the leader lock and of the schedule. */
export const SWEEP = 'ratelimit.sweep';

/**
 * Calls `sweep` of each store in use that has it (the `database` store deletes the expired rows of
 * `ratelimit_buckets`) with batches of `ratelimit.sweep.batch`, under leader lock
 * `ratelimit.sweep`. With quotas, it also expires the stale quota holds and deletes old windows.
 * When another process holds the lock, it logs `ratelimit.sweep.skipped`.
 */
export const sweepJob = job({
  kind: SWEEP,
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const cfg = cfgOf(ctx.container);
    const lock = leader(SWEEP, ctx.container.get(DB));
    if (!(await lock.acquire())) {
      ctx.log.info('ratelimit.sweep.skipped', { reason: 'another process holds the leader lock' });
      return;
    }
    try {
      const opts = { batch: cfg.sweep.batch, signal: ctx.signal };
      const now = ctx.container.get(CLOCK).now();
      let deleted = 0;
      for (const store of sweptStores(ctx.container, cfg)) deleted += (await store.sweep?.(now, opts)) ?? 0;
      const quotas = usesQuotas(cfg) ? await ctx.container.get(QUOTAS).sweep(opts) : { expired: 0, deleted: 0 };
      ctx.log.info('ratelimit.sweep.done', { deleted, holdsExpired: quotas.expired, quotaRowsDeleted: quotas.deleted });
    } finally {
      await lock.release();
    }
  },
});

