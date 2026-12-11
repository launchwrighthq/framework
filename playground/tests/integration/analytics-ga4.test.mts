// The playground runs GA4 in hybrid mode on the fake ga4 driver, with one tag for the web client
// and one for the Mini App. The queue module is on, so a server send goes through the job
// `analytics.ga4.send`. The playground also enables `perf` with a production server to measure.
import { type FakeGa4Driver, GA4 } from '@launchwrighthq/analytics';
import { GA4_COLLECT_PATH } from '@launchwrighthq/analytics/ga4';
import { CONFIG } from '@launchwrighthq/kernel';
import { DEFAULT_RUNS, type PerfConfig } from '@launchwrighthq/perf';
import { QUEUE } from '@launchwrighthq/queue';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { type Booted, bootPlayground } from '../support/playground.mts';

const { ga4 } = projectConfig.modules.analytics;
const PURCHASE = { transaction_id: 'order-1', currency: 'USD', value: 9.99, items: [{ item_id: 'pro' }] };

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground();
});
afterAll(async () => booted?.app.shutdown());

function fakeDriver(): FakeGa4Driver {
  return booted.app.get(GA4).drivers.driver('fake') as FakeGa4Driver;
}

/** Runs the due jobs of the queue until none is due. */
async function pump(): Promise<void> {
  const worker = booted.app.get(QUEUE).worker({ scheduler: false, concurrency: 1 });
  for (let i = 0; i < 50 && (await worker.runOnce()) > 0; i += 1);
}

describe('GA4.send', () => {
  it('sends a Mini App purchase once to the mini tag with its own secret and the browser session', async () => {
    // The collect test queues its own job; run it first, so the count below holds this send only.
    await pump();
    const before = fakeDriver().sent.length;
    const request = new Request('https://playground.test/tg/reader', { headers: { cookie: '_ga=GA1.1.111.222; lw_consent=a:g,d:d' } });
    const result = await booted.app.get(GA4).send({ name: 'purchase', params: PURCHASE }, { request, surface: 'mini' });
    expect(result.queued).toBe(true);

    await pump();

    const sent = fakeDriver().sent.slice(before).map((s) => [s.request.measurementId, s.request.apiSecret, s.request.body.client_id, s.request.body.events.map((e) => e.name)]);
    expect(sent).toEqual([[ga4.tags.mini.measurementId, ga4.tags.mini.apiSecret, '111.222', ['purchase']]]);
  });

  it('skips the send when the visitor denied analytics', async () => {
    const request = new Request('https://playground.test/', { headers: { cookie: '_ga=GA1.1.333.444; lw_consent=a:d,d:d' } });
    const result = await booted.app.get(GA4).send({ name: 'purchase', params: PURCHASE }, { request, surface: 'web' });
    expect([result.skipped, result.queued]).toEqual(['consent', false]);
  });
});

describe('POST /v1/analytics/collect', () => {
  it('takes a server event of the page and sets a signed lw_cid cookie', async () => {
    const res = await booted.hono.request(GA4_COLLECT_PATH, {
      method: 'POST',
      // The route checks the origin, and the page posts a JSON Blob with sendBeacon.
      headers: { 'content-type': 'application/json', origin: 'http://localhost', cookie: 'lw_consent=a:g,d:g' },
      body: JSON.stringify({ surface: 'web', events: [{ name: 'purchase', params: PURCHASE }] }),
    });
    expect(res.status).toBe(204);
    // The value is `<client id>.<signature>`: the signature is a base64url HMAC-SHA256, 43 characters.
    expect(res.headers.getSetCookie().filter((c) => /^lw_cid=\d{10}\.\d{10}\.[A-Za-z0-9_-]{43}; /.test(c))).toHaveLength(1);
  });
});

describe('perf', () => {
  it('measures the production server of the api app', () => {
    const perf = booted.app.get(CONFIG).section<PerfConfig>('perf');
    expect([perf.serve?.ready, perf.pages, perf.runs]).toEqual([projectConfig.modules.perf.serve.ready, projectConfig.modules.perf.pages, DEFAULT_RUNS]);
  });
});
