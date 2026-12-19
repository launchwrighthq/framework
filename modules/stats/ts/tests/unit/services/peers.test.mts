// The local interface of the optional peer `queue` of stats. The typecheck assigns the real queue
// module to it, so a queue change that breaks stats fails the gate.
import { describe, expect, it } from 'vitest';
import { queuePeer, type StatsQueuePeer } from '../../../src/services/peers.mts';

describe('queuePeer', () => {
  it('loads the real queue module that matches StatsQueuePeer', async () => {
    const real: StatsQueuePeer = await import('@launchwrighthq/queue');
    const loaded = await queuePeer();
    expect(loaded?.QUEUE).toBe(real.QUEUE);
  });
});
