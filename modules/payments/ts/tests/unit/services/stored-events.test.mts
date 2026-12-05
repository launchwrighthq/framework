// The stored form of a provider event keeps what a store settlement reads.
import { describe, expect, it } from 'vitest';
import { eventFromJson, eventJson } from '../../../src/services/stored-events.mts';

describe('eventJson', () => {
  it('keeps the product and the trial flag of a store event', () => {
    const event = { providerRef: 'p1', chargeRef: '2000000000000020', status: 'succeeded' as const, productId: 'premium.monthly', trial: true, occurredAt: new Date('2026-12-01T00:00:00Z'), raw: null };
    expect(eventFromJson(eventJson(event))).toMatchObject({ productId: 'premium.monthly', trial: true });
  });
});
