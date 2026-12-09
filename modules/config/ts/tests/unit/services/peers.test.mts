// The local interface of the optional peer `queue` of config. The typecheck assigns the real
// queue module to it, so a queue change that breaks config fails the gate.
import type { OutboxEvent } from '@launchwrighthq/queue';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ConfigQueuePeer, PeerOutboxEvent } from '../../../src/services/peers.mts';

describe('the optional peer interface of config', () => {
  it('matches the real queue module with ConfigQueuePeer', async () => {
    const queue: ConfigQueuePeer = await import('@launchwrighthq/queue');
    expectTypeOf<PeerOutboxEvent>().toExtend<OutboxEvent>();
    expect([queue.OUTBOX.name, typeof queue.writeOutbox]).toEqual(['queue.outbox', 'function']);
  });
});
