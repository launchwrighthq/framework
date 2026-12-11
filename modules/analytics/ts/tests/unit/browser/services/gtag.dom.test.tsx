// GA4 in jsdom: the queue before consent, the script after it, redaction, the user id, several
// tags, the catalogue check and the off loader.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineGa4Event, GA4_LIMITS, z } from '../../../../src/ga4/index.mts';
import {
  createConsentStore,
  forgetAnalyticsUser,
  GTAG_SRC,
  initAnalytics,
  pageView,
  redactAddress,
  resetAnalytics,
  setAnalyticsUser,
  track,
} from '../../../../src/browser/index.mts';

type Host = { dataLayer?: unknown[]; gtag?: unknown };
const host = globalThis as unknown as Host;

/** The calls in `dataLayer`, each as a plain array. */
const calls = (): unknown[][] => (host.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>));
const scripts = (): string[] => [...document.head.querySelectorAll('script')].map((s) => s.src);

beforeEach(() => history.replaceState(null, '', '/enter?t=secret-token&x=1#tgWebAppData=signed'));
afterEach(() => {
  resetAnalytics();
  delete host.dataLayer;
  delete host.gtag;
  document.head.replaceChildren();
  localStorage.clear();
});

describe('initAnalytics', () => {
  it('queues the config with denied consent and loads the tag only after analytics is granted', () => {
    const consent = createConsentStore({ storage: null });
    initAnalytics({ measurementId: 'G-TEST1', consent, campaign: { source: 'newsletter', name: 'spring' } });
    expect(calls()[0]).toEqual(['consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }]);
    expect(calls()[2]).toEqual([
      'config',
      'G-TEST1',
      { send_page_view: false, page_location: 'http://localhost:3000/enter?t=redacted&x=1', debug_mode: false, campaign_source: 'newsletter', campaign_name: 'spring' },
    ]);
    expect(scripts()).toEqual([]);
    consent.set({ analytics: 'granted' });
    expect(calls().at(-1)).toEqual(['consent', 'update', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }]);
    expect(scripts()).toEqual([`${GTAG_SRC}?id=G-TEST1`]);
  });

  it('sends page views and events to its own stream only', () => {
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }) });
    pageView('/articles/7?token=abc', 'Article');
    track('sign_up', { method: 'email' });
    expect(calls().slice(-2)).toEqual([
      ['event', 'page_view', { page_path: '/articles/7?token=redacted', page_location: 'http://localhost:3000/enter?t=redacted&x=1', page_title: 'Article', send_to: 'G-TEST1' }],
      ['event', 'sign_up', { method: 'email', send_to: 'G-TEST1' }],
    ]);
  });

  it('keeps the user id in memory before the analytics grant, writes it at the grant and removes it at a denial', () => {
    const consent = createConsentStore({ storage: null });
    initAnalytics({ measurementId: 'G-TEST1', consent });
    setAnalyticsUser('u-42');
    expect(calls()).toContainEqual(['set', { user_id: 'u-42' }]);
    expect(localStorage.getItem('lw.analytics.userId')).toBeNull();
    consent.set({ analytics: 'granted' });
    expect(localStorage.getItem('lw.analytics.userId')).toBe('u-42');
    consent.set({ analytics: 'denied' });
    expect(localStorage.getItem('lw.analytics.userId')).toBeNull();
  });

  it('names the next launch with the remembered user id until sign-out', () => {
    const consent = createConsentStore({ storage: null, defaults: { analytics: 'granted' } });
    initAnalytics({ measurementId: 'G-TEST1', consent });
    setAnalyticsUser('u-42');
    resetAnalytics();
    delete host.dataLayer;
    delete host.gtag;
    initAnalytics({ measurementId: 'G-TEST1', consent });
    expect(calls()).toContainEqual(['set', { user_id: 'u-42' }]);
    forgetAnalyticsUser();
    expect(localStorage.getItem('lw.analytics.userId')).toBeNull();
  });

  it('sends a broken gtag error to onError and keeps the page going', () => {
    const errors: string[] = [];
    host.gtag = () => {
      throw new Error('blocked');
    };
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), onError: (_e, command) => errors.push(command) });
    expect(() => track('x')).not.toThrow();
    expect(errors).toEqual(['consent', 'js', 'config', 'event']);
  });
});

describe('initAnalytics with several tags', () => {
  it('sends one config per tag and each event only to the GA4 tags that take it', () => {
    initAnalytics({
      tags: [
        { measurementId: 'G-WEB1', campaign: { source: 'site' } },
        { measurementId: 'G-PLANS1', events: ['plan_chosen'] },
        { measurementId: 'AW-123', kind: 'ads' },
      ],
      consent: createConsentStore({ storage: null, defaults: { analytics: 'granted' } }),
      serverContainerUrl: 'https://tags.example.com',
    });
    const configs = calls().filter((c) => c[0] === 'config');
    expect(configs.map((c) => c[1])).toEqual(['G-WEB1', 'G-PLANS1', 'AW-123']);
    expect(configs[0]?.[2]).toMatchObject({ campaign_source: 'site', server_container_url: 'https://tags.example.com' });
    expect(configs[2]).toEqual(['config', 'AW-123']);
    track('sign_up', { method: 'email' });
    track('plan_chosen', { plan: 'pro' });
    expect(calls().slice(-2)).toEqual([
      ['event', 'sign_up', { method: 'email', send_to: 'G-WEB1' }],
      ['event', 'plan_chosen', { plan: 'pro', send_to: ['G-WEB1', 'G-PLANS1'] }],
    ]);
    expect(scripts()).toEqual([`${GTAG_SRC}?id=G-WEB1`]);
  });
});

describe('the catalogue check of a browser send', () => {
  const orderPaid = defineGa4Event('order_paid', z.object({ order: z.string() }), { via: 'server' });

  it('throws analytics.ga4.via for a server event in development', () => {
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), mode: 'hybrid', dev: true });
    expect(() => track(orderPaid, { order: 'o-1' })).toThrow(expect.objectContaining({ code: 'analytics.ga4.via' }));
    expect(calls().filter((c) => c[0] === 'event')).toEqual([]);
  });

  it('reports a server event to onError in production and sends nothing', () => {
    const errors: unknown[] = [];
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), dev: false, onError: (e) => errors.push(e) });
    track('order_paid', { order: 'o-1' });
    expect(errors).toEqual([expect.objectContaining({ code: 'analytics.ga4.via' })]);
    expect(calls().filter((c) => c[0] === 'event')).toEqual([]);
  });

  it('sends a server event from the browser when the events config moves it to the client', () => {
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), dev: true, events: { order_paid: { via: 'client' } } });
    track('order_paid', { order: 'o-1' });
    expect(calls().at(-1)).toEqual(['event', 'order_paid', { order: 'o-1', send_to: 'G-TEST1' }]);
  });

  it('reports an unknown name of strict mode to onError', () => {
    const errors: unknown[] = [];
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), strict: true, dev: false, onError: (e) => errors.push(e) });
    track('never_defined');
    expect(errors).toEqual([expect.objectContaining({ code: 'analytics.ga4.unknown' })]);
  });

  it('throws analytics.ga4.invalid for a value over the GA4 length in development', () => {
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), dev: true });
    expect(() => track('order_note', { text: 'x'.repeat(GA4_LIMITS.valueLength + 1) })).toThrow(expect.objectContaining({ code: 'analytics.ga4.invalid' }));
  });
});

describe('initAnalytics with the off loader', () => {
  it('reports once in development and turns every call into a no-op', () => {
    const errors: unknown[] = [];
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null, defaults: { analytics: 'granted' } }), loader: 'off', dev: true, onError: (e) => errors.push(e) });
    pageView('/a');
    track('sign_up');
    setAnalyticsUser('u-1');
    expect(errors).toEqual([expect.objectContaining({ code: 'analytics.ga4.off' })]);
    expect(host.dataLayer).toBeUndefined();
    expect(scripts()).toEqual([]);
  });
});

describe('redactAddress', () => {
  it('replaces credential values, drops the fragment and keeps a relative address relative', () => {
    expect(redactAddress('https://app.example.com/a?code=1&b=2#x')).toBe('https://app.example.com/a?code=redacted&b=2');
    expect(redactAddress('/a?t=1', ['t'])).toBe('/a?t=redacted');
  });

  it('throws analytics.ga4.invalid for an address that is not a URL', () => {
    expect(() => redactAddress('https://[x')).toThrow(expect.objectContaining({ code: 'analytics.ga4.invalid', context: { field: 'page_location' } }));
  });
});

describe('pageView with a bad path', () => {
  it('sends the error to onError and never throws into the app', () => {
    const errors: Array<[unknown, string]> = [];
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), dev: false, onError: (e, command) => errors.push([e, command]) });
    expect(() => pageView('//[x')).not.toThrow();
    expect(errors).toEqual([[expect.objectContaining({ code: 'analytics.ga4.invalid' }), 'page_view']]);
    expect(calls().filter((c) => c[0] === 'event')).toEqual([]);
  });
});
