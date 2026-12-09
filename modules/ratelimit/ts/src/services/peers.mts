// The optional peers `queue` and `config` of ratelimit. They load through `optionalPeer` with
// variable specifiers, and the interfaces list only the members that ratelimit calls, so a project
// without them type-checks the ratelimit sources. `tests/unit/services/peers.test.mts` assigns the
// real modules.
import type { Db } from '@launchwrighthq/db';
import { optionalPeer, type PeerLeaderLock, type QueuePeer, type Token } from '@launchwrighthq/kernel';

const QUEUE_PEER = '@launchwrighthq/queue';
const CONFIG_PEER = '@launchwrighthq/config';

/** The members of `@launchwrighthq/queue` that ratelimit reads. */
export interface RatelimitQueuePeer extends QueuePeer {
  /** The leader lock `name` on a connection of `db`. */
  leader(name: string, db: Db): PeerLeaderLock;
}

/** The members of `@launchwrighthq/config` that ratelimit reads. */
export interface ConfigPeer {
  readonly DYNAMIC_CONFIG: Token<{ get(key: string): unknown }>;
}

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<RatelimitQueuePeer | undefined> {
  return optionalPeer<RatelimitQueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));
}

/** `@launchwrighthq/config`, or undefined when it is not installed. */
export function configPeer(): Promise<ConfigPeer | undefined> {
  return optionalPeer<ConfigPeer>(CONFIG_PEER, () => import(/* @vite-ignore */ CONFIG_PEER));
}
