// The local interfaces of the optional peers `observe` and `db` of http. The typecheck assigns the
// real modules to them, so a change of a peer that breaks http fails the gate.
import { createContainer } from '@launchwrighthq/kernel';
import type { VitalsSink, VitalsStatus } from '@launchwrighthq/observe';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { RequestStatusClass, RequestVitals } from '../../../src/services/metrics.mts';
import type { HttpDbPeer, HttpObservePeer } from '../../../src/services/peers.mts';

describe('the optional peer interface of http', () => {
  it('matches the real observe module with HttpObservePeer', async () => {
    const observe: HttpObservePeer = await import('@launchwrighthq/observe');
    expectTypeOf<VitalsSink>().toExtend<RequestVitals>();
    expectTypeOf<RequestStatusClass>().toEqualTypeOf<VitalsStatus>();
    expect([typeof observe.METRICS.name, typeof observe.VITALS_SINK.name]).toEqual(['string', 'string']);
  });

  it('matches the real db module with HttpDbPeer', async () => {
    const db: HttpDbPeer = await import('@launchwrighthq/db');
    expect(db.runInAppFrame(createContainer(), () => 'in the frame')).toBe('in the frame');
  });
});
