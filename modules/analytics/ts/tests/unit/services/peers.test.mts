// The local interface of the optional peer `queue` of analytics. The typecheck assigns the real
// queue module to it, so a queue change that breaks analytics fails the gate.
import { describe, expect, it } from 'vitest';
import type { AnalyticsQueuePeer } from '../../../src/services/peers.mts';

describe('the optional peer interface of analytics', () => {
  it('matches the real queue module with AnalyticsQueuePeer', async () => {
    const queue: AnalyticsQueuePeer = await import('@launchwrighthq/queue');
    expect([queue.QUEUE.name, typeof queue.PermanentJobError]).toEqual(['queue', 'function']);
  });
});
