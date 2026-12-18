// The optional peer `queue` of stats. It loads through `optionalPeer` with a variable specifier,
// and the interface lists only the members that stats calls, so a project without `queue`
// type-checks the stats sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { optionalPeer, type QueuePeer } from '@launchwrighthq/kernel';

const QUEUE_PEER = '@launchwrighthq/queue';

/** The members of `@launchwrighthq/queue` that stats reads. */
export type StatsQueuePeer = QueuePeer;

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<StatsQueuePeer | undefined> {
  return optionalPeer<StatsQueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));
}
