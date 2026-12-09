// The optional peers `cache` and `queue` of proxy. They load through `optionalPeer` with variable
// specifiers, and the interfaces list only the members that proxy calls, so a project without
// them type-checks the proxy sources. `tests/unit/services/peers.test.mts` assigns the real modules.
import { optionalPeer, type QueuePeer, type Token } from '@launchwrighthq/kernel';
import type { BreakerCache } from './breaker.mts';

const CACHE_PEER = '@launchwrighthq/cache';
const QUEUE_PEER = '@launchwrighthq/queue';

/** The part of a cache driver of `cache` that proxy calls. */
export interface PeerCacheDriver extends BreakerCache {
  supports(cap: string): boolean;
}

/** The members of `@launchwrighthq/cache` that proxy reads. */
export interface CachePeer {
  readonly CACHE: Token<{ driver(): PeerCacheDriver }>;
}

/** The part of the interval runner of `queue` behind `INTERVALS` that proxy calls. */
export interface PeerIntervals {
  /** Adds task `name`, which runs `work` every `everyMs` under a leader lock. */
  every(name: string, everyMs: number, work: () => Promise<void>, opts?: { atStart?: boolean }): void;
}

/** The members of `@launchwrighthq/queue` that proxy reads. */
export interface ProxyQueuePeer extends QueuePeer {
  readonly INTERVALS: Token<PeerIntervals>;
}

/** `@launchwrighthq/cache`, or undefined when it is not installed. */
export function cachePeer(): Promise<CachePeer | undefined> {
  return optionalPeer<CachePeer>(CACHE_PEER, () => import(/* @vite-ignore */ CACHE_PEER));
}

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<ProxyQueuePeer | undefined> {
  return optionalPeer<ProxyQueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));
}
