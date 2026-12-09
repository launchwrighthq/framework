import { routes } from '@launchwrighthq/http';
import { CLOCK } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { CLIENT_SSR_METRICS } from '../../../src/index.mts';
import { createPageRenderer, type RenderSample, sinkMetrics, type SsrMetrics } from '../../../src/services/server.mts';
import { fakeAdapter, payloadOf, serveRenderer } from '../../support/fake-adapter.mts';

interface Sent {
  kind: 'counter' | 'histogram';
  name: string;
  value: number | undefined;
  tags: Record<string, string> | undefined;
}

function fakeSink(sent: Sent[]) {
  return {
    counter: (name: string, value?: number, tags?: Record<string, string>) => sent.push({ kind: 'counter', name, value, tags }),
    histogram: (name: string, value: number, tags?: Record<string, string>) => sent.push({ kind: 'histogram', name, value, tags }),
  };
}

describe('sinkMetrics', () => {
  it('records the render duration and the payload size per page', () => {
    const sent: Sent[] = [];
    sinkMetrics(() => fakeSink(sent)).render({ page: 'home', durationMs: 42, payloadBytes: 1300 });
    expect(sent).toEqual([
      { kind: 'histogram', name: 'client.ssr.duration_ms', value: 42, tags: { page: 'home' } },
      { kind: 'histogram', name: 'client.ssr.payload_bytes', value: 1300, tags: { page: 'home' } },
    ]);
  });

  it('counts a hydration mismatch with the page', () => {
    const sent: Sent[] = [];
    sinkMetrics(() => fakeSink(sent)).mismatch('discover');
    expect(sent).toEqual([{ kind: 'counter', name: 'client.hydration.mismatch', value: 1, tags: { page: 'discover' } }]);
  });
});

describe('render metrics', () => {
  it('records one sample per streamed document with the payload bytes', async () => {
    const samples: RenderSample[] = [];
    const metrics: SsrMetrics = { render: (s) => samples.push(s), mismatch: () => undefined };
    const clock = fakeClock();
    const table = routes((r) => r.group({ name: 'site', locales: 'none' }, (g) => g.page('/', 'home')));
    const { hono } = await serveRenderer(() => createPageRenderer(fakeAdapter(), { pages: { home: { default: '<p>home</p>', load: () => ({ n: 1 }) } }, api: () => ({}) }), table, (app) => {
      app.instance(CLOCK, clock);
      app.instance(CLIENT_SSR_METRICS, metrics);
    });
    const html = await (await hono.request('/')).text();
    const json = html.slice(html.indexOf('>', html.indexOf('id="__lw_page"')) + 1, html.indexOf('</script>', html.indexOf('id="__lw_page"')));
    expect(payloadOf(html).page).toBe('home');
    expect(samples).toEqual([{ page: 'home', durationMs: 0, payloadBytes: new TextEncoder().encode(json).byteLength }]);
  });
});
