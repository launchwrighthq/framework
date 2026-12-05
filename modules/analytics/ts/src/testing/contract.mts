import assert from 'node:assert/strict';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { sha256 as hex } from '@launchwrighthq/kernel/fs';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { type AdPixelDriver, PIXEL_SPEC_VERSION, type PixelEvent } from '../drivers/pixel/contract.mts';

const CAPABILITIES = new Set(['test-events', 'user-data']);

/**
 * The event of the contract cases. `make()` of `runContract` gives a driver whose network takes
 * this event with a 2xx answer (a recorded fixture for a real driver).
 */
export function contractEvent(over: Partial<PixelEvent> = {}): PixelEvent {
  return {
    eventId: 'evt-contract-0001',
    name: 'purchase',
    at: new Date('2026-11-11T10:00:00Z'),
    user: {
      email: '  Ann.Lee@Example.COM ',
      phone: '+1 202 555-0142',
      externalId: 'user-42',
      ip: '203.0.113.7',
      userAgent: 'Mozilla/5.0 (contract)',
    },
    sourceUrl: 'https://app.example.com/checkout',
    value: 9.99,
    currency: 'EUR',
    ...over,
  };
}

function wire(d: AdPixelDriver, e: PixelEvent): string {
  const r = d.prepare(e);
  return `${r.url}\n${JSON.stringify(r.headers)}\n${r.body}`;
}

async function rejectsInvalid(fn: () => Promise<unknown>): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof LaunchwrightError, `expected LaunchwrightError analytics.pixel.invalid, got ${String(err)}`);
    assert.equal(err.code, 'analytics.pixel.invalid');
    return true;
  });
}

/**
 * The contract suite of the `pixel` driver kind.
 * Every driver runs it: `runContract(pixelContract, () => new MyPixelDriver(...))`.
 */
export const pixelContract = defineContract<AdPixelDriver>('pixel', PIXEL_SPEC_VERSION, [
  {
    name: 'names only known capabilities',
    run(d) {
      for (const cap of d.capabilities) assert.ok(CAPABILITIES.has(cap), `unknown capability ${cap}`);
    },
  },
  {
    name: 'send gives an ok result with the driver name and the event id',
    async run(d) {
      const r = await d.send(contractEvent());
      assert.equal(r.ok, true, r.error);
      assert.equal(r.retry, false);
      assert.equal(r.driver, d.name);
      assert.equal(r.eventId, 'evt-contract-0001');
      assert.ok(r.status !== null && r.status >= 200 && r.status < 300, `status ${String(r.status)}`);
    },
  },
  {
    name: 'prepare sends the event id for dedupe',
    run(d) {
      assert.ok(d.prepare(contractEvent()).body.includes('"evt-contract-0001"'));
    },
  },
  {
    name: 'prepare never sends a plain email, phone or external id',
    run(d) {
      const out = wire(d, contractEvent());
      for (const plain of ['Ann.Lee@Example.COM', 'ann.lee@example.com', '12025550142', '202 555-0142', 'user-42']) {
        assert.ok(!out.includes(plain), `the request holds the plain value ${plain}`);
      }
    },
  },
  {
    name: 'prepare hashes the email trimmed and lower case when the driver sends user data',
    run(d) {
      const out = wire(d, contractEvent());
      if (d.supports('user-data')) assert.ok(out.includes(hex('ann.lee@example.com')), 'no SHA-256 of the normal email');
      assert.ok(!out.includes(hex('  Ann.Lee@Example.COM ')), 'the email was hashed without trim and lower case');
    },
  },
  {
    name: 'prepare gives one POST request',
    run(d) {
      const r = d.prepare(contractEvent());
      assert.equal(r.method, 'POST');
      assert.ok(new URL(r.url).protocol === 'https:', r.url);
      assert.doesNotThrow(() => JSON.parse(r.body));
    },
  },
  {
    name: 'send and prepare refuse an invalid event',
    async run(d) {
      await rejectsInvalid(() => d.send(contractEvent({ eventId: '' })));
      await rejectsInvalid(() => d.send(contractEvent({ eventId: 'x'.repeat(101) })));
      await rejectsInvalid(() => d.send(contractEvent({ at: new Date('nope') })));
      await rejectsInvalid(() => d.send(contractEvent({ currency: undefined })));
      await rejectsInvalid(() => d.send(contractEvent({ currency: 'euro' })));
      assert.throws(() => d.prepare(contractEvent({ name: '' })), (e: unknown) => e instanceof LaunchwrightError && e.code === 'analytics.pixel.invalid');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/pixel.cases.json') });
