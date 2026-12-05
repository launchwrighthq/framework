import { CLOCK, createApp } from '@launchwrighthq/kernel';
import { FakeMetricsDriver, METRICS, observeProvider, VITALS } from '@launchwrighthq/observe';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { buildHonoApp, HTTP_METRICS, HttpError, httpProvider, type RequestSample, routes, statusClass } from '../../../src/index.mts';
import { fixedSizingProvider } from '../../../src/testing/index.mts';
import { bootApp, quiet } from '../../support/boot.mts';

const table = routes((r) => {
  r.get('/users/:id', ({ input }) => ({ id: (input as { id: string }).id }));
  r.get('/boom', () => {
    throw new HttpError(503, 'test.down', 'down');
  });
});

describe('http.requests through observe METRICS', () => {
  it('counts each answer with route, method and status_class on the observe fake driver', async () => {
    const app = createApp({
      providers: [httpProvider, fixedSizingProvider, observeProvider],
      config: { http: { csrf: false }, observe: { metrics: { default: 'fake' } } },
      logger: quiet,
    });
    await app.boot();
    const hono = buildHonoApp(app, [table]);
    expect((await hono.request('/users/1')).status).toBe(200);
    expect((await hono.request('/users/2')).status).toBe(200);
    expect((await hono.request('/boom')).status).toBe(503);
    expect((await hono.request('/nowhere')).status).toBe(404);

    const driver = app.get(METRICS).driver() as FakeMetricsDriver;
    await driver.flush();
    const counts = driver.series
      .filter((s) => s.name === 'http.requests')
      .map((s) => ({ tags: s.tags, value: s.type === 'counter' ? s.value : Number.NaN }))
      .sort((a, b) => a.tags.route!.localeCompare(b.tags.route!));
    expect(counts).toEqual([
      { tags: { route: '/boom', method: 'GET', status_class: '5xx' }, value: 1 },
      { tags: { route: '/users/:id', method: 'GET', status_class: '2xx' }, value: 2 },
      { tags: { route: 'unmatched', method: 'GET', status_class: '4xx' }, value: 1 },
    ]);
    await app.shutdown();
  });

  it('keeps an HTTP_METRICS that the project bound', async () => {
    const seen: RequestSample[] = [];
    const app = createApp({ providers: [httpProvider, fixedSizingProvider, observeProvider], config: { observe: { metrics: { default: 'fake' } } }, logger: quiet });
    app.instance(HTTP_METRICS, { request: (s) => void seen.push(s) });
    await app.boot();
    await buildHonoApp(app, [table]).request('/users/9');
    expect(seen).toEqual([{ route: '/users/:id', method: 'GET', status: 200 }]);
    await app.shutdown();
  });

  it('counts nothing without the observe provider, and a failing recorder never changes the response', async () => {
    const plain = await bootApp();
    expect(plain.has(HTTP_METRICS)).toBe(false);
    const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {}, logger: quiet });
    app.instance(HTTP_METRICS, {
      request: () => {
        throw new Error('sink down');
      },
    });
    await app.boot();
    expect((await buildHonoApp(app, [table]).request('/users/3')).status).toBe(200);
  });

  it('records each answer with its latency in the observe vitals line', async () => {
    const clock = fakeClock();
    const app = createApp({
      providers: [httpProvider, fixedSizingProvider, observeProvider],
      config: { http: { csrf: false }, observe: { logs: { default: 'fake' }, vitals: { intervalMs: 60_000 } } },
      logger: quiet,
    });
    app.instance(CLOCK, clock);
    await app.boot();
    const slow = routes((r) => r.get('/slow', async () => (await clock.advance(700), 'done')));
    const hono = buildHonoApp(app, [table, slow]);
    await hono.request('/users/1');
    await hono.request('/boom');
    await hono.request('/nowhere');
    await hono.request('/slow');
    const line = app.get(VITALS).line();
    await app.shutdown();
    expect({ requests: line.requests, err4xx: line.err4xx, err5xx: line.err5xx, p95: line.p95 }).toEqual({ requests: 4, err4xx: 1, err5xx: 1, p95: 1000 });
  });

  it('maps a status to its class', () => {
    expect([200, 204, 301, 404, 429, 500, 503].map(statusClass)).toEqual(['2xx', '2xx', '3xx', '4xx', '4xx', '5xx', '5xx']);
  });
});
