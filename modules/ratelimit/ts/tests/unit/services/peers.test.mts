// The local interfaces of the optional peers `queue` and `config` of ratelimit. The typecheck
// assigns the real modules to them, so a queue or config change that breaks ratelimit fails the gate.
import { describe, expect, it } from 'vitest';
import type { ConfigPeer, RatelimitQueuePeer } from '../../../src/services/peers.mts';

describe('the optional peer interfaces of ratelimit', () => {
  it('matches the real queue and config modules with RatelimitQueuePeer and ConfigPeer', async () => {
    const queue: RatelimitQueuePeer = await import('@launchwrighthq/queue');
    const config: ConfigPeer = await import('@launchwrighthq/config');
    expect([typeof queue.leader, config.DYNAMIC_CONFIG.name]).toEqual(['function', 'config.dynamic']);
  });
});
