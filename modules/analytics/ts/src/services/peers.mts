// The optional peer `queue` of analytics. It loads through `optionalPeer` with a variable
// specifier, and the interfaces list only the members that analytics calls, so a project without
// `queue` type-checks the analytics sources. `tests/unit/services/peers.test.mts` assigns the real
// module.
import type { Db } from '@launchwrighthq/db';
import { optionalPeer, type PeerJobDef, type QueuePeer } from '@launchwrighthq/kernel';
import type { PermanentErrorClass } from '../jobs/ga4-send.job.mts';

const QUEUE_PEER = '@launchwrighthq/queue';

/** The part of the queue manager that analytics calls. */
export interface PeerQueue {
  /** Queues one job of `def`. With `tx`, the job goes in that transaction. */
  dispatch<P>(def: PeerJobDef<P>, payload: P, opts?: { tx?: Db }): Promise<string>;
}

/** The members of `@launchwrighthq/queue` that analytics reads. */
export interface AnalyticsQueuePeer extends QueuePeer<PeerQueue> {
  readonly PermanentJobError: PermanentErrorClass;
}

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<AnalyticsQueuePeer | undefined> {
  return optionalPeer<AnalyticsQueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));
}
