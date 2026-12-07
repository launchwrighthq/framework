// Web vitals in jsdom with a stubbed web-vitals module: the test calls each metric callback.
import { afterEach, describe, expect, it } from 'vitest';
import { type CollectBody, createConsentStore, initAnalytics, resetAnalytics, type WebVitalsApi, type WebVitalsMetric } from '../../../../src/browser/index.mts';

type Host = { dataLayer?: unknown[]; gtag?: unknown };
const host = globalThis as unknown as Host;

afterEach(() => {
  resetAnalytics();
  delete host.dataLayer;
  delete host.gtag;
  document.head.replaceChildren();
});

type Callback = (metric: WebVitalsMetric) => void;

/** A web-vitals stub that keeps each callback by metric name, and counts its loads. */
function stubVitals() {
  const callbacks: Record<string, Callback> = {};
  let loads = 0;
  const api: WebVitalsApi = {
    onLCP: (fn) => void (callbacks.LCP = fn),
    onINP: (fn) => void (callbacks.INP = fn),
    onCLS: (fn) => void (callbacks.CLS = fn),
    onFCP: (fn) => void (callbacks.FCP = fn),
    onTTFB: (fn) => void (callbacks.TTFB = fn),
  };
  return { callbacks, loads: () => loads, load: () => (loads++, Promise.resolve(api)) };
}

const lcp: WebVitalsMetric = { name: 'LCP', value: 1180, rating: 'good', id: 'v5-1-2', navigationType: 'navigate' };
const lcpParams = { metric_name: 'LCP', value: 1180, rating: 'good', metric_id: 'v5-1-2', navigation_type: 'navigate' };
const calls = (): unknown[][] => (host.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>));

describe('initAnalytics with vitals', () => {
  it('loads web-vitals after the start and sends one web_vitals event per metric', async () => {
    const vitals = stubVitals();
    const consent = createConsentStore({ storage: null });
    initAnalytics({ measurementId: 'G-TEST1', consent, vitals: true, webVitals: vitals.load });
    expect(vitals.loads()).toBe(0);
    consent.set({ analytics: 'granted' });
    await Promise.resolve();
    expect(Object.keys(vitals.callbacks).sort()).toEqual(['CLS', 'FCP', 'INP', 'LCP', 'TTFB']);
    vitals.callbacks.LCP?.(lcp);
    expect(calls().at(-1)).toEqual(['event', 'web_vitals', { ...lcpParams, send_to: 'G-TEST1' }]);
  });

  it('loads no web-vitals by default', async () => {
    const vitals = stubVitals();
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null, defaults: { analytics: 'granted' } }), webVitals: vitals.load });
    await Promise.resolve();
    expect(vitals.loads()).toBe(0);
  });

  it('posts the vitals event to the collect route in server mode', async () => {
    const vitals = stubVitals();
    const bodies: Blob[] = [];
    initAnalytics({
      consent: createConsentStore({ storage: null, defaults: { analytics: 'granted' } }),
      mode: 'server',
      vitals: true,
      webVitals: vitals.load,
      storage: null,
      beacon: (_url, body) => (bodies.push(body), true),
    });
    await Promise.resolve();
    vitals.callbacks.LCP?.(lcp);
    const sent = JSON.parse(await (bodies[0] as Blob).text()) as CollectBody;
    expect(sent.events).toEqual([{ name: 'web_vitals', params: lcpParams }]);
  });
});
