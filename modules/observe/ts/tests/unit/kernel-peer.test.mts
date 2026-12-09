// The kernel interface `ObservePeer` is what other modules type the optional peer `observe` with.
// The typecheck assigns the real observe module to it, so an observe change that breaks them fails the gate.
import type { ObservePeer, PeerMetricsDriver } from '@launchwrighthq/kernel';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { MetricsDriver } from '../../src/index.mts';

describe('ObservePeer', () => {
  it('matches the real observe module and its metrics driver', async () => {
    const observe: ObservePeer = await import('../../src/index.mts');
    expectTypeOf<MetricsDriver>().toExtend<PeerMetricsDriver>();
    expect(observe.METRICS.name).toBe('observe.metrics');
  });
});
