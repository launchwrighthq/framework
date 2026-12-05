// The local interface of the optional peer `queue` of mail. The typecheck assigns
// the real queue module to it, so a queue change that breaks mail fails the gate.
import { describe, expect, it } from 'vitest';
import type { QueuePeer } from '../../../src/services/peers.mts';

describe('the optional peer interface of mail', () => {
  it('matches the real queue module with QueuePeer', async () => {
    const queue: QueuePeer = await import('@launchwrighthq/queue');
    expect([typeof queue.schedule, typeof queue.stepBackoffMs]).toEqual(['function', 'function']);
  });
});
