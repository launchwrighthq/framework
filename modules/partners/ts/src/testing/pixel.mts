// The contract suite of the driver kind `partners.pixel`. A subject is a driver with the call that
// it takes: its vendor ids, its credential and the vendor event of one map row. The suite sends
// three events with fixed ids, so a real driver answers from recorded HTTP: `evt-ok` delivers,
// `evt-busy` gets a 429 and `evt-bad` gets a 400.
import assert from 'node:assert/strict';
import type { Driver } from '@launchwrighthq/kernel';
import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { PIXEL_SPEC_VERSION, type PixelCall, type PixelDriver, type PixelEvent } from '../drivers/pixel/contract.mts';

/** The time of every contract event. A driver under the suite runs on a clock a few minutes later. */
export const CONTRACT_AT = new Date('2026-12-01T12:00:00Z');

/** A driver with the call of one integration, as the suite runs it. */
export interface PixelSubject extends Driver {
  driver: PixelDriver;
  /** The call of the event `eventId`. */
  call(eventId: string): PixelCall;
}

/** The server event of the suite: a first payment with every identifier that a vendor takes. */
export function contractEvent(eventId: string): PixelEvent {
  return {
    key: 'user.paid_first',
    eventId,
    at: CONTRACT_AT,
    value: { amount: 9.99, currency: 'USD' },
    identity: {
      externalId: '5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8',
      emailHash: 'b4c9a289323b21a01c3e940f150eb9b8c542587f1abfd8f0e1cc1ffc5e475514',
      clickIds: { fbc: 'fb.1.1764590400000.abc', fbp: 'fb.1.1764590400000.42', ttclid: 'tt-click-1', gclid: 'Cj0-click-1', ga_client_id: '1234567.1764590400' },
      userAgent: 'Mozilla/5.0',
      ip: '203.0.113.7',
    },
    test: false,
  };
}

/** A subject of a driver: `call` gives the same settings, credential and vendor event for each event. */
export function pixelSubject(driver: PixelDriver, base: Omit<PixelCall, 'event'>): PixelSubject {
  return {
    name: driver.name,
    specVersion: driver.specVersion,
    capabilities: driver.capabilities,
    supports: (cap) => driver.supports(cap),
    driver,
    call: (eventId) => ({ ...base, event: contractEvent(eventId) }),
  };
}

export const pixelContract = defineContract<PixelSubject>('partners.pixel', PIXEL_SPEC_VERSION, [
  {
    name: 'names its host, its map field and only known capabilities',
    run(s) {
      assert.ok(s.driver.name.length > 0);
      assert.ok(s.driver.host.length > 0 && !s.driver.host.includes('/'));
      assert.ok(s.driver.field.length > 0);
      for (const cap of s.driver.capabilities) assert.ok(cap === 'test', `unknown capability ${cap}`);
    },
  },
  {
    name: 'delivers an event and keeps the request without the credential',
    async run(s) {
      const call = s.call('evt-ok');
      const out = await s.driver.send(call);
      assert.equal(out.kind, 'delivered', JSON.stringify(out));
      assert.ok(out.request !== undefined);
      if (call.credential !== null) assert.ok(!JSON.stringify(out.request).includes(call.credential), 'the request holds the credential');
    },
  },
  {
    name: 'retries an event that the vendor answers with 429',
    async run(s) {
      const out = await s.driver.send(s.call('evt-busy'));
      assert.equal(out.kind, 'retry', JSON.stringify(out));
      assert.equal(out.status, 429);
    },
  },
  {
    name: 'fails an event that the vendor refuses with 400 for good',
    async run(s) {
      const out = await s.driver.send(s.call('evt-bad'));
      assert.equal(out.kind, 'permanent', JSON.stringify(out));
      assert.equal(out.status, 400);
      assert.equal(out.kind === 'permanent' ? out.closedReason : 'none', undefined);
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/pixel.cases.json') });
