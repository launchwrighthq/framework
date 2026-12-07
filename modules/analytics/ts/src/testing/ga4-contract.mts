import assert from 'node:assert/strict';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { type Ga4Driver, type Ga4Request, GA4_SPEC_VERSION } from '../drivers/ga4/contract.mts';
import type { MpBody } from '../services/ga4-wire.mts';

const CAPABILITIES = new Set(['validate']);

/**
 * The request of the contract cases. `make()` of `runContract` gives a driver whose collect
 * endpoint takes it with a 2xx answer and whose validation endpoint gives no message (a recorded
 * fixture for a real driver).
 */
export function contractGa4Request(body: Partial<MpBody> = {}): Ga4Request {
  return {
    measurementId: 'G-ABC123XYZ9',
    apiSecret: 'ga-test-secret-not-real',
    body: {
      client_id: '111.222',
      user_id: 'user-42',
      timestamp_micros: 1_794_391_200_000_000,
      consent: { ad_user_data: 'GRANTED', ad_personalization: 'DENIED' },
      events: [{ name: 'purchase', params: { transaction_id: 'T-1001', value: 9.99, currency: 'EUR', session_id: 1_794_390_000, engagement_time_msec: 1 } }],
      ...body,
    },
  };
}

function refusesInvalid(fn: () => unknown, field: string): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof LaunchwrightError, `expected LaunchwrightError analytics.ga4.invalid, got ${String(err)}`);
    assert.equal(err.code, 'analytics.ga4.invalid');
    assert.equal(err.context.field, field);
    return true;
  });
}

/**
 * The contract suite of the `ga4` driver kind.
 * Every driver runs it: `runContract(ga4Contract, () => new MyGa4Driver(...))`.
 */
export const ga4Contract = defineContract<Ga4Driver>('ga4', GA4_SPEC_VERSION, [
  {
    name: 'names only known capabilities',
    run(d) {
      for (const cap of d.capabilities) assert.ok(CAPABILITIES.has(cap), `unknown capability ${cap}`);
    },
  },
  {
    name: 'send gives an ok result with a 2xx status',
    async run(d) {
      const r = await d.send(contractGa4Request());
      assert.equal(r.ok, true, r.error);
      assert.equal(r.retry, false);
      assert.ok(r.status !== null && r.status >= 200 && r.status < 300, `status ${String(r.status)}`);
    },
  },
  {
    name: 'prepare posts the body as JSON to the collect path with the id and the secret in the query',
    run(d) {
      const r = d.prepare(contractGa4Request());
      const url = new URL(r.url);
      assert.equal(r.method, 'POST');
      assert.equal(url.protocol, 'https:');
      assert.equal(url.pathname, '/mp/collect');
      assert.equal(url.searchParams.get('measurement_id'), 'G-ABC123XYZ9');
      assert.equal(url.searchParams.get('api_secret'), 'ga-test-secret-not-real');
      assert.deepEqual(JSON.parse(r.body), contractGa4Request().body);
    },
  },
  {
    name: 'prepare gives the validation path for the debug endpoint',
    run(d) {
      assert.equal(new URL(d.prepare(contractGa4Request(), 'debug').url).pathname, '/debug/mp/collect');
    },
  },
  {
    name: 'validate gives no message for a request that GA4 takes',
    async run(d) {
      if (!d.supports('validate')) return;
      assert.deepEqual(await d.validate(contractGa4Request()), []);
    },
  },
  {
    name: 'prepare refuses a request without a client id, without events or over 25 events',
    run(d) {
      refusesInvalid(() => d.prepare(contractGa4Request({ client_id: '' })), 'client_id');
      refusesInvalid(() => d.prepare(contractGa4Request({ events: [] })), 'events');
      const many = Array.from({ length: 26 }, (_, i) => ({ name: 'select_content', params: { content_id: `c${i}` } }));
      refusesInvalid(() => d.prepare(contractGa4Request({ events: many })), 'events');
      refusesInvalid(() => d.prepare({ ...contractGa4Request(), apiSecret: '' }), 'apiSecret');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/ga4.cases.json') });
