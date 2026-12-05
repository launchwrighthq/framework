// GA4 in jsdom: the queue before consent, the script after it, redaction and the user id.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

  it('names the next launch with the remembered user id until sign-out', () => {
    const consent = createConsentStore({ storage: null });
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

describe('redactAddress', () => {
  it('replaces credential values, drops the fragment and keeps a relative address relative', () => {
    expect(redactAddress('https://app.example.com/a?code=1&b=2#x')).toBe('https://app.example.com/a?code=redacted&b=2');
    expect(redactAddress('/a?t=1', ['t'])).toBe('/a?t=redacted');
  });
});
