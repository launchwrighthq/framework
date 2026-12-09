// The local interface of the optional peer `analytics` of modals. The typecheck assigns the real
// analytics module to it, so an analytics change that breaks modals fails the gate.
import type { PropsSchema } from '@launchwrighthq/analytics';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { AnalyticsPeer, PeerPropsSchema } from '../../../src/services/peers.mts';

describe('the optional peer interface of modals', () => {
  it('matches the real analytics module with AnalyticsPeer', async () => {
    const analytics: AnalyticsPeer = await import('@launchwrighthq/analytics');
    expectTypeOf<PeerPropsSchema>().toEqualTypeOf<PropsSchema>();
    expect(analytics.ANALYTICS.name).toBe('analytics');
  });
});
