// The server transport in jsdom: no Google script, and one JSON post per event to the collect route.
import { afterEach, describe, expect, it } from 'vitest';
import { COLLECT_PATH, type CollectBody, createConsentStore, initAnalytics, pageView, resetAnalytics, setAnalyticsUser, track } from '../../../../src/browser/index.mts';

type Host = { dataLayer?: unknown[]; gtag?: unknown };
const host = globalThis as unknown as Host;

afterEach(() => {
  resetAnalytics();
  delete host.dataLayer;
  delete host.gtag;
  document.head.replaceChildren();
});

const consent = () => createConsentStore({ storage: null, defaults: { analytics: 'granted' } });

describe('initAnalytics with the server transport', () => {
  it('posts each event with sendBeacon and loads no Google script', async () => {
    const posts: { url: string; body: Blob }[] = [];
    initAnalytics({ consent: consent(), transport: 'server', surface: 'mini', storage: null, beacon: (url, body) => (posts.push({ url, body }), true) });
    setAnalyticsUser('u-9');
    pageView('/shows/1', 'Show');
    track('sign_up', { method: 'telegram' });
    const bodies = (await Promise.all(posts.map((p) => p.body.text()))).map((t) => JSON.parse(t) as CollectBody);
    expect(posts.map((p) => [p.url, p.body.type])).toEqual([
      [COLLECT_PATH, 'application/json'],
      [COLLECT_PATH, 'application/json'],
    ]);
    expect(bodies).toEqual([
      { surface: 'mini', user_id: 'u-9', events: [{ name: 'page_view', params: { page_location: 'http://localhost:3000/', page_title: 'Show' } }] },
      { surface: 'mini', user_id: 'u-9', events: [{ name: 'sign_up', params: { method: 'telegram' } }] },
    ]);
    expect(document.head.querySelectorAll('script')).toHaveLength(0);
    expect(host.dataLayer).toBeUndefined();
  });

  it('falls back to fetch with keepalive when sendBeacon refuses the body', () => {
    const posts: { url: string; init: RequestInit }[] = [];
    initAnalytics({
      consent: consent(),
      mode: 'server',
      collectPath: '/collect',
      beacon: () => false,
      fetch: (url, init) => (posts.push({ url, init }), Promise.resolve(undefined)),
    });
    track('sign_up', { method: 'email' });
    expect(posts).toEqual([
      {
        url: '/collect',
        init: { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events: [{ name: 'sign_up', params: { method: 'email' } }] }) },
      },
    ]);
  });
});
