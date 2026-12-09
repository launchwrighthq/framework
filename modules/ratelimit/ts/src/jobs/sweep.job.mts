// The sweeper of the rate stores that keep expired buckets, such as the `database` store. `queue`
// is an optional peer, so this file does not import it: the provider passes the loaded package.
import { DB } from '@launchwrighthq/db';
import { CLOCK, type PeerJobDef, z } from '@launchwrighthq/kernel';
import { cfgOf, sweptStores, usesQuotas } from '../provider.mts';
import type { RatelimitQueuePeer } from '../services/peers.mts';
import { QUOTAS } from '../tokens.mts';

/** The name of the leader lock and of the schedule. */
export const SWEEP = 'ratelimit.sweep';

let built: PeerJobDef<void> | undefined;

/**
 * The definition of job `ratelimit.sweep`, one per process, with `leader` of the loaded `queue`
 * package. It calls `sweep` of each store in use that has it (the `database` store deletes the
 * expired rows of `ratelimit_buckets`) with batches of `ratelimit.sweep.batch`, under leader lock
 * `ratelimit.sweep`. With quotas, it also expires the stale quota holds and deletes old windows.
 * When another process holds the lock, it logs `ratelimit.sweep.skipped`.
 */
export function sweepJob(queue: Pick<RatelimitQueuePeer, 'leader'>): PeerJobDef<void> {
  built ??= {
    kind: SWEEP,
    schema: z.void(),
    maxAttempts: 3,
    async handle(_payload, ctx) {
      const cfg = cfgOf(ctx.container);
      const lock = queue.leader(SWEEP, ctx.container.get(DB));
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
  };
  return built;
}
