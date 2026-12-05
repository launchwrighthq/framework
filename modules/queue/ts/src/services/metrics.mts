// The queue gauges of the monitoring catalogue: `queue.depth`, `queue.oldest.age.seconds` and
// `queue.dead`, each with tag `queue` = the job kind. One process sends them: the holder of leader
// lock `queue.metrics`. The worker maintenance timer calls `tick()`; it sends every `intervalMs`.
import type { Db } from '@launchwrighthq/db';
import type { Logger } from '@launchwrighthq/kernel';
import type { KindStats, QueueDriver } from '../drivers/queue/contract.mts';
import { type LeaderLock, leader } from './leader.mts';

/** The leader lock name of the queue gauges. */
export const METRICS_LOCK = 'queue.metrics';

/** The gauge names of the monitoring catalogue. */
export const QUEUE_GAUGES = { depth: 'queue.depth', oldestAge: 'queue.oldest.age.seconds', dead: 'queue.dead' } as const;

/** What the gauges go to: the `observe` METRICS driver has this shape. */
export interface GaugeSink {
  gauge(name: string, value: number, tags?: Record<string, string>): void;
}

export interface QueueMetricsDeps {
  driver: Pick<QueueDriver, 'stats'>;
  /** The registered job kinds. Each gets a sample, 0 when it has no ready or dead job. */
  kinds: () => Iterable<string>;
  /** The sink, read at each send, so a driver swap in tests takes effect. */
  sink: () => GaugeSink;
  /** With a database, only the holder of leader lock `queue.metrics` sends. */
  db?: Db | undefined;
  intervalMs: number;
  log?: Logger | undefined;
  now?: () => number;
}

/** Sends the queue gauges on a schedule under a leader lock. */
export class QueueMetrics {
  private readonly lock: LeaderLock | undefined;
  private last = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: QueueMetricsDeps) {
    this.lock = deps.db ? leader(METRICS_LOCK, deps.db) : undefined;
  }

  /** True while this process holds the leader lock (or has no database to lock on). */
  get leading(): boolean {
    return this.lock?.held ?? true;
  }

  /** Sends the gauges when `intervalMs` has passed and this process leads. True when it sent. */
  async tick(): Promise<boolean> {
    const now = (this.deps.now ?? Date.now)();
    if (now - this.last < this.deps.intervalMs) return false;
    // A process that does not lead tries the lock again only after the interval.
    this.last = now;
    if (this.lock && !(await this.lock.acquire())) return false;
    await this.send();
    return true;
  }

  /** Reads the stats and sets one sample per gauge and kind. Returns the stats it sent. */
  async send(): Promise<KindStats[]> {
    if (!this.deps.driver.stats) return [];
    const byKind = new Map<string, KindStats>();
    for (const kind of this.deps.kinds()) byKind.set(kind, { kind, depth: 0, oldestAgeSeconds: 0, dead: 0 });
    for (const s of await this.deps.driver.stats()) byKind.set(s.kind, s);
    const sink = this.deps.sink();
    const stats = [...byKind.values()].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
    for (const s of stats) {
      const tags = { queue: s.kind };
      sink.gauge(QUEUE_GAUGES.depth, s.depth, tags);
      sink.gauge(QUEUE_GAUGES.oldestAge, Math.round(s.oldestAgeSeconds), tags);
      sink.gauge(QUEUE_GAUGES.dead, s.dead, tags);
    }
    this.deps.log?.debug('queue.metrics.sent', { kinds: stats.length });
    return stats;
  }

  /** Gives the leader lock back. */
  async stop(): Promise<void> {
    await this.lock?.release();
  }
}
