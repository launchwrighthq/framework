// The local interfaces of the optional peers `cache` and `queue` of proxy. The typecheck assigns
// the real modules to them, so a cache or queue change that breaks proxy fails the gate.
import { describe, expect, it } from 'vitest';
import type { CachePeer, ProxyQueuePeer } from '../../../src/services/peers.mts';

describe('the optional peer interfaces of proxy', () => {
  it('matches the real cache and queue modules with CachePeer and ProxyQueuePeer', async () => {
    const cache: CachePeer = await import('@launchwrighthq/cache');
    const queue: ProxyQueuePeer = await import('@launchwrighthq/queue');
    expect([cache.CACHE.name, queue.INTERVALS.name]).toEqual(['cache', 'queue.intervals']);
  });
});
