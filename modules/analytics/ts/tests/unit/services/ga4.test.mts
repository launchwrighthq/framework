import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { type App, createApp, createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { type FakeQueueDriver, type JobContext, jobOf, QUEUE, queueProvider } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { analyticsConfig, analyticsProvider, type FakeGa4Driver, GA4, GA4_MAX_AGE_MS, Ga4DriverManager, Ga4Service, type Ga4ServiceDeps } from '../../../src/index.mts';
import { Ga4Registry, ga4Events } from '../../../src/ga4/index.mts';

const STREAM = 'GS2.1.s1765101000$o4$g1$t1765101100$j60$l0$h0';

// Hybrid mode routes an event with no `via` to the page tag, so the server events of these tests name their transport.
const SERVER_EVENTS = { purchase: { via: 'server' }, select_content: { via: 'server' }, login: { via: 'server' } };

function make(ga4: Record<string, unknown> = {}, deps: Partial<Ga4ServiceDeps> = {}) {
  const config = analyticsConfig.parse({ ga4: { measurementId: 'G-ABC123XYZ9', drivers: { fake: { apiSecret: 'fake-secret' } }, events: SERVER_EVENTS, ...ga4 } }).ga4;
  const drivers = new Ga4DriverManager(config, createContainer());
  const clock = fakeClock('2026-12-07T10:00:00Z');
  const svc = new Ga4Service({ config, drivers, now: () => clock.now(), validate: false, registry: new Ga4Registry(), ...deps });
  return { svc, clock, fake: drivers.driver() as FakeGa4Driver };
}

function request(cookie: string, headers: Record<string, string> = {}): Request {
  return new Request('https://app.example.com/checkout', { headers: { cookie, ...headers } });
}

const GRANTED = 'lw_consent=a:g,d:g';
const purchase = { name: ga4Events.purchase, params: { transaction_id: 'T-1', currency: 'EUR', value: 9.99, items: [{ item_id: 'pro' }] } };

const TAGS = {
  web: { measurementId: 'G-WEB1234567', surfaces: ['web'], apiSecret: 'web-secret' },
  mini: { measurementId: 'G-MINI123456', surfaces: ['mini'], apiSecret: 'mini-secret' },
};

describe('Ga4Service.send', () => {
  it('joins the browser session from the _ga and GS2 stream cookies', async () => {
    const { svc, fake } = make();
    await svc.send(purchase, { request: request(`_ga=GA1.1.111.222; _ga_ABC123XYZ9=${STREAM}; ${GRANTED}`, { 'user-agent': 'UA/1' }), userId: 'user-42', ip: '203.0.113.7' });
    const body = fake.sent[0]?.request.body;
    expect(body).toMatchObject({ client_id: '111.222', user_id: 'user-42', ip_override: '203.0.113.7', user_agent: 'UA/1' });
    expect(body?.events[0]?.params).toMatchObject({ session_id: 1765101000, engagement_time_msec: 1, transaction_id: 'T-1' });
  });

  it('joins the session of a GS1 stream cookie', async () => {
    const { svc, fake } = make();
    await svc.send(purchase, { request: request(`_ga=GA1.1.111.222; _ga_ABC123XYZ9=GS1.1.1765101000.4.1.1765101100.0.0.0; ${GRANTED}`) });
    expect(fake.sent[0]?.request.body.events[0]?.params.session_id).toBe(1765101000);
  });

  it('refuses a send with no client id source and sends nothing', async () => {
    const { svc, fake } = make();
    await expect(svc.send(purchase, { request: request(GRANTED) })).rejects.toMatchObject({ code: 'analytics.ga4.client_id' });
    expect(fake.sent).toEqual([]);
  });

  it('skips a send when analytics consent is denied and counts the skip', async () => {
    const skips: string[] = [];
    const { svc, fake } = make({}, { onSkip: (r) => skips.push(r) });
    const r = await svc.send(purchase, { request: request('_ga=GA1.1.111.222; lw_consent=a:d,d:g') });
    expect(r).toMatchObject({ skipped: 'consent', results: [] });
    expect(fake.sent).toEqual([]);
    expect(skips).toEqual(['consent']);
  });

  it('sends the ad signals of the ads purpose in the consent field', async () => {
    const { svc, fake } = make();
    await svc.send(purchase, { request: request('_ga=GA1.1.111.222; lw_consent=a:g,d:d') });
    expect(fake.sent[0]?.request.body.consent).toEqual({ ad_user_data: 'DENIED', ad_personalization: 'DENIED' });
  });

  it('takes consentDefault for a visitor with no consent cookie', async () => {
    const { svc, fake } = make({ consentDefault: 'granted' });
    await svc.send(purchase, { clientId: '111.222' });
    expect(fake.sent).toHaveLength(1);
  });

  it('splits 26 events into requests of 25 and 1', async () => {
    const { svc, fake } = make();
    const events = Array.from({ length: 26 }, (_, i) => ({ name: 'select_content', params: { content_id: `c${i}` } }));
    await svc.send(events, { clientId: '111.222', consent: { analytics: 'granted', ads: 'granted' } });
    expect(fake.sent.map((s) => s.request.body.events.length)).toEqual([25, 1]);
  });

  it('refuses an event older than 72 hours', async () => {
    const { svc, clock } = make();
    const at = new Date(clock.now() - GA4_MAX_AGE_MS - 1_000);
    await expect(svc.send({ ...purchase, at }, { clientId: '111.222' })).rejects.toMatchObject({ code: 'analytics.ga4.too_old' });
  });

  it('refuses more than 25 user properties', async () => {
    const { svc } = make({ consentDefault: 'granted' });
    const userProperties = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`p${i}`, i]));
    await expect(svc.send(purchase, { clientId: '111.222', userProperties })).rejects.toMatchObject({ code: 'analytics.ga4.invalid', context: { field: 'user_properties' } });
  });

  it('refuses an event that the config routes to the page', async () => {
    const { svc } = make({ events: { share: { via: 'client' } }, consentDefault: 'granted' });
    await expect(svc.send({ name: 'share' }, { clientId: '111.222' })).rejects.toMatchObject({ code: 'analytics.ga4.via' });
  });

  it('refuses an event without via in hybrid mode, because the page tag sends it', async () => {
    const { svc, fake } = make({ events: {}, consentDefault: 'granted' });
    await expect(svc.send(purchase, { clientId: '111.222' })).rejects.toMatchObject({ code: 'analytics.ga4.via' });
    expect(fake.sent).toEqual([]);
  });

  it('sends an event without via in server mode', async () => {
    const { svc, fake } = make({ mode: 'server', events: {}, consentDefault: 'granted' });
    await svc.send(purchase, { clientId: '111.222' });
    expect(fake.sent).toHaveLength(1);
  });

  it('skips a send that no ga4 tag with an API secret takes, and counts the skip', async () => {
    const skips: string[] = [];
    const { svc, fake } = make({ drivers: { fake: {} }, consentDefault: 'granted' }, { onSkip: (r) => skips.push(r) });
    expect(await svc.send(purchase, { clientId: '111.222' })).toMatchObject({ ok: true, skipped: 'no_tag', queued: false, results: [] });
    expect([skips, fake.sent]).toEqual([['no_tag'], []]);
  });

  it('reads the client id of a signed lw_cid cookie', async () => {
    const { svc, fake } = make({ consentDefault: 'granted' });
    await svc.send(purchase, { request: request(`lw_cid=111.222.${'a'.repeat(43)}`) });
    expect(fake.sent[0]?.request.body.client_id).toBe('111.222');
  });

  it('checks the events of a send and sends nothing', () => {
    const { svc, fake } = make({ consentDefault: 'granted' });
    expect(() => svc.check({ name: 'search', params: {} }, { clientId: '111.222' })).toThrow(expect.objectContaining({ code: 'analytics.ga4.via' }));
    expect(() => svc.check(purchase, { clientId: '111.222' })).not.toThrow();
    expect(fake.sent).toEqual([]);
  });

  it('refuses every send in client mode', async () => {
    const { svc } = make({ mode: 'client' });
    await expect(svc.send(purchase, { clientId: '111.222' })).rejects.toMatchObject({ code: 'analytics.ga4.via' });
  });

  it('throws analytics.ga4.invalid with the text of a validation message and sends nothing', async () => {
    const message = { fieldPath: 'events[0].params.currency', description: 'Currency is not valid.', validationCode: 'VALUE_INVALID' };
    const { svc, fake } = make({ drivers: { fake: { apiSecret: 'fake-secret', messages: [message] } }, consentDefault: 'granted' }, { validate: true });
    await expect(svc.send(purchase, { clientId: '111.222' })).rejects.toThrow(/events\[0\]\.params\.currency: Currency is not valid\. \(VALUE_INVALID\)/);
    expect(fake.sent).toEqual([]);
  });

  it('gives retry and the status of a 5xx answer without the queue', async () => {
    const { svc } = make({ drivers: { fake: { apiSecret: 'fake-secret', status: 503 } }, consentDefault: 'granted' });
    expect(await svc.send(purchase, { clientId: '111.222' })).toMatchObject({ ok: false, retry: true, status: 503, queued: false });
  });

  it('queues one job payload per request with the caller transaction and no secret', async () => {
    const queued: Array<{ payload: unknown; tx: unknown }> = [];
    const tx = { marker: 'tx' } as never;
    const { svc, fake } = make({ consentDefault: 'granted' }, { dispatch: async (payload, t) => queued.push({ payload, tx: t }) });
    expect(await svc.send(purchase, { clientId: '111.222', tx })).toMatchObject({ ok: true, queued: true });
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ payload: { tag: 'default', body: { client_id: '111.222' } }, tx });
    expect(JSON.stringify(queued)).not.toContain('fake-secret');
    expect(fake.sent).toEqual([]);
  });
});

describe('Ga4Service.send with several tags', () => {
  it('posts once with the secret of the mini tag for surface mini', async () => {
    const { svc, fake } = make({ measurementId: undefined, tags: TAGS, consentDefault: 'granted' });
    await svc.send(purchase, { clientId: '111.222', surface: 'mini' });
    expect(fake.sent.map((s) => [s.request.measurementId, s.request.apiSecret])).toEqual([['G-MINI123456', 'mini-secret']]);
  });

  it('reads the surface from the stream cookie of a tag', async () => {
    const { svc, fake } = make({ measurementId: undefined, tags: TAGS, consentDefault: 'granted' });
    await svc.send(purchase, { request: request(`_ga=GA1.1.111.222; _ga_WEB1234567=${STREAM}`) });
    expect(fake.sent.map((s) => s.request.measurementId)).toEqual(['G-WEB1234567']);
  });

  it('refuses a send with no surface and no stream cookie', async () => {
    const { svc, fake } = make({ measurementId: undefined, tags: TAGS, consentDefault: 'granted' });
    await expect(svc.send(purchase, { clientId: '111.222' })).rejects.toMatchObject({ code: 'analytics.ga4.surface' });
    expect(fake.sent).toEqual([]);
  });

  it('sends a tag only the events that its events list names', async () => {
    const tags = { ...TAGS, conv: { measurementId: 'G-CONV123456', surfaces: ['web'], apiSecret: 'conv-secret', events: ['purchase'] } };
    const { svc, fake } = make({ measurementId: undefined, tags, consentDefault: 'granted' });
    await svc.send([purchase, { name: 'login' }], { clientId: '111.222', surface: 'web' });
    expect(fake.sent.map((s) => [s.request.measurementId, s.request.body.events.map((e) => e.name)])).toEqual([
      ['G-WEB1234567', ['purchase', 'login']],
      ['G-CONV123456', ['purchase']],
    ]);
  });

  it('sends no request to an ads tag or a tag without a secret', async () => {
    const tags = { web: { measurementId: 'G-WEB1234567', surfaces: ['web'] }, ads: { measurementId: 'AW-123456789', surfaces: ['web'], kind: 'ads' } };
    const { svc, fake } = make({ measurementId: undefined, tags, consentDefault: 'granted' });
    expect(await svc.send(purchase, { clientId: '111.222', surface: 'web' })).toMatchObject({ ok: true, results: [] });
    expect(fake.sent).toEqual([]);
  });
});

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

async function bootWithQueue(fake: Record<string, unknown> = {}): Promise<App> {
  const app = createApp({
    providers: [dbProvider, cacheProvider, queueProvider, analyticsProvider],
    config: {
      db: { driver: 'pglite' },
      cache: { default: 'memory' },
      queue: { default: 'fake' },
      analytics: { ga4: { measurementId: 'G-ABC123XYZ9', consentDefault: 'granted', events: SERVER_EVENTS, drivers: { fake: { apiSecret: 'fake-secret', ...fake } } } },
    },
    env: 'local',
    logger: jsonLogger({ write: () => undefined }),
  });
  await app.boot();
  apps.push(app);
  return app;
}

async function runJob(app: App): Promise<unknown> {
  const job = [...(app.get(QUEUE).driver() as FakeQueueDriver).jobs.values()][0];
  // The handler reads only the container of its context.
  return jobOf('analytics.ga4.send')?.handle(job?.payload, { container: app } as unknown as JobContext);
}

describe('Ga4Service.send with the queue module', () => {
  it('queues job analytics.ga4.send and the job sends the request', async () => {
    const app = await bootWithQueue();
    expect(await app.get(GA4).send(purchase, { clientId: '111.222' })).toMatchObject({ queued: true });
    const jobs = [...(app.get(QUEUE).driver() as FakeQueueDriver).jobs.values()];
    expect(jobs.map((j) => [j.kind, (j.payload as { tag: string }).tag])).toEqual([['analytics.ga4.send', 'default']]);
    await runJob(app);
    expect((app.get(GA4).drivers.driver() as FakeGa4Driver).sent.map((s) => s.request.apiSecret)).toEqual(['fake-secret']);
  });

  it('retries a 5xx answer and ends a 4xx answer as permanent', async () => {
    const retry = await bootWithQueue({ status: 503 });
    await retry.get(GA4).send(purchase, { clientId: '111.222' });
    await expect(runJob(retry)).rejects.toMatchObject({ code: 'analytics.ga4.unavailable' });
    const dead = await bootWithQueue({ status: 400 });
    await dead.get(GA4).send(purchase, { clientId: '111.222' });
    await expect(runJob(dead)).rejects.toMatchObject({ code: 'queue.job.permanent' });
  });
});
