// The kernel interfaces `QueuePeer`, `PeerJobDef`, `PeerJobContext` and `PeerLeaderLock` are what
// other modules type the optional peer `queue` with. The typecheck assigns the real queue module
// and its types to them, in both directions for a job definition, so a queue change that breaks
// those modules fails the gate.
import { type PeerJobContext, type PeerJobDef, type PeerLeaderLock, type QueuePeer, z } from '@launchwrighthq/kernel';
import { describe, expect, expectTypeOf, it, onTestFinished } from 'vitest';
import { type JobContext, type JobDef, type LeaderLock, type QueueManager, registeredSchedules } from '../../src/index.mts';

describe('QueuePeer', () => {
  it('matches the real queue module and its job types', async () => {
    const queue: QueuePeer<Pick<QueueManager, 'dispatch' | 'register'>> = await import('../../src/index.mts');
    expectTypeOf<JobContext>().toExtend<PeerJobContext>();
    expectTypeOf<JobDef<void>>().toExtend<PeerJobDef<void>>();
    expectTypeOf<PeerJobDef<{ id: string }>>().toExtend<JobDef<{ id: string }>>();
    expectTypeOf<LeaderLock>().toExtend<PeerLeaderLock>();
    expect([queue.QUEUE.name, typeof queue.job, typeof queue.schedule]).toEqual(['queue', 'function', 'function']);
  });

  it('passes the tenants of a schedule to the real queue module', async () => {
    const queue: QueuePeer = await import('../../src/index.mts');
    const def = queue.job<void>({ kind: 'queue_test.peer_each', schema: z.void(), async handle() {} });
    onTestFinished(queue.schedule('queue_test.peer_each', '0 6 * * *', def, { tenants: 'each' }));
    expect(registeredSchedules().find((s) => s.name === 'queue_test.peer_each')?.tenants).toBe('each');
  });
});
