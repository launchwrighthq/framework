// The kernel interfaces `QueuePeer`, `PeerJobDef`, `PeerJobContext` and `PeerLeaderLock` are what
// other modules type the optional peer `queue` with. The typecheck assigns the real queue module
// and its types to them, in both directions for a job definition, so a queue change that breaks
// those modules fails the gate.
import type { PeerJobContext, PeerJobDef, PeerLeaderLock, QueuePeer } from '@launchwrighthq/kernel';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { JobContext, JobDef, LeaderLock, QueueManager } from '../../src/index.mts';

describe('QueuePeer', () => {
  it('matches the real queue module and its job types', async () => {
    const queue: QueuePeer<Pick<QueueManager, 'dispatch' | 'register'>> = await import('../../src/index.mts');
    expectTypeOf<JobContext>().toExtend<PeerJobContext>();
    expectTypeOf<JobDef<void>>().toExtend<PeerJobDef<void>>();
    expectTypeOf<PeerJobDef<{ id: string }>>().toExtend<JobDef<{ id: string }>>();
    expectTypeOf<LeaderLock>().toExtend<PeerLeaderLock>();
    expect([queue.QUEUE.name, typeof queue.job, typeof queue.schedule]).toEqual(['queue', 'function', 'function']);
  });
});
