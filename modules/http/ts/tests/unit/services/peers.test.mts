// The local interface of the optional peer `observe` of http. The typecheck assigns the real
// observe module to it, so an observe change that breaks http fails the gate.
import type { VitalsSink, VitalsStatus } from '@launchwrighthq/observe';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { RequestStatusClass, RequestVitals } from '../../../src/services/metrics.mts';
import type { HttpObservePeer } from '../../../src/services/peers.mts';

describe('the optional peer interface of http', () => {
  it('matches the real observe module with HttpObservePeer', async () => {
    const observe: HttpObservePeer = await import('@launchwrighthq/observe');
    expectTypeOf<VitalsSink>().toExtend<RequestVitals>();
    expectTypeOf<RequestStatusClass>().toEqualTypeOf<VitalsStatus>();
    expect([typeof observe.METRICS.name, typeof observe.VITALS_SINK.name]).toEqual(['string', 'string']);
  });
});
