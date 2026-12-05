// Job `cache.sweep`. `queue.schedule` registers it when the queue is installed, so this file does
// not import `@launchwrighthq/queue`. The leader lock loads through the peer.
import { DB, type Db } from '@launchwrighthq/db';
import { CONFIG, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { CacheConfig } from '../config.mts';
import { databaseConfig } from '../drivers/cache/database.mts';
import { type PeerJobDef, queuePeer } from '../services/peers.mts';
import { type SweepOptions, sweepExpired } from '../services/sweep.mts';

/** The leader lock name of the sweeper, under lock class `queue.leader` of the `db` lock registry. */
export const SWEEP_LOCK = 'cache.sweep';

export interface SweepReport {
  /** False when another process held the leader lock, so this run deleted nothing. */
  ran: boolean;
  deleted: number;
}

/**
 * Runs `sweepExpired` under leader lock `cache.sweep`. A second holder skips the run. The lock is
 * the `leader` of `queue`, so a call without the queue package throws `cache.sweep.queue`.
 */
export async function sweepExclusive(db: Db, opts: SweepOptions): Promise<SweepReport> {
  const queue = await queuePeer();
  if (queue === undefined) throw new LaunchwrightError('cache.sweep.queue', 'The cache sweeper needs the leader lock of the queue module: install @launchwrighthq/queue.');
  const lock = queue.leader(SWEEP_LOCK, db);
  if (!(await lock.acquire())) return { ran: false, deleted: 0 };
  try {
    return { ran: true, deleted: await sweepExpired(db, opts) };
  } finally {
    await lock.release();
  }
}

/** Deletes the expired rows of `cache_entries`. `cacheProvider` schedules it on `cache.drivers.database.sweepCron`. */
export const sweepJob: PeerJobDef = {
  kind: 'cache.sweep',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const cfg = ctx.container.get(CONFIG).section<CacheConfig>('cache');
    const { sweepBatch } = databaseConfig.parse(cfg.drivers['database'] ?? {});
    const report = await sweepExclusive(ctx.container.get(DB), { batch: sweepBatch, signal: ctx.signal });
    if (report.ran) ctx.log.info('cache.sweep.done', { deleted: report.deleted });
    else ctx.log.info('cache.sweep.skipped', { reason: 'another process holds the leader lock' });
  },
};
