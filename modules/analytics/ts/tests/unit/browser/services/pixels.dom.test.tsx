// The browser ad pixels in jsdom: one eventId on every network, the consent gate, and once per id.
import { afterEach, describe, expect, it } from 'vitest';
import { createConsentStore, createPixels, GOOGLE_ADS_LAYER, META_PIXEL_SRC, newEventId, TIKTOK_PIXEL_SRC } from '../../../../src/browser/index.mts';

type Host = Record<string, unknown>;
const host = globalThis as unknown as Host;

afterEach(() => {
  for (const k of ['fbq', '_fbq', 'ttq', 'TiktokAnalyticsObject', GOOGLE_ADS_LAYER]) delete host[k];
  document.head.replaceChildren();
  sessionStorage.clear();
});

const metaQueue = (): unknown[][] => (host.fbq as { queue: unknown[][] }).queue;
const tiktokQueue = (code: string): unknown[][] => (host.ttq as { _i: Record<string, unknown[][]> })._i[code] ?? [];
const adsLayer = (): unknown[][] => ((host[GOOGLE_ADS_LAYER] as unknown[]) ?? []).map((a) => Array.from(a as ArrayLike<unknown>));

function pixels(granted: boolean) {
  const consent = createConsentStore({ storage: null, defaults: granted ? { ads: 'granted' } : {} });
  const p = createPixels({ consent, meta: ['111'], tiktok: ['CODE1'], google: ['AW-9/abc'], names: { tiktok: { Purchase: 'CompletePayment' } } });
  return { consent, p };
}

describe('createPixels', () => {
  it('sends one conversion to Meta, TikTok and Google Ads with the same event id', () => {
    const { p } = pixels(true);
    const eventId = p.conversion({ eventId: 'evt-1', name: 'Purchase', value: 9, currency: 'EUR', contentIds: ['plan-pro'] });
    expect(eventId).toBe('evt-1');
    expect(metaQueue()).toContainEqual(['trackSingle', '111', 'Purchase', { value: 9, currency: 'EUR', content_ids: ['plan-pro'] }, { eventID: 'evt-1' }]);
    expect(tiktokQueue('CODE1')).toContainEqual(['track', 'CompletePayment', { value: 9, currency: 'EUR', content_type: 'product', contents: [{ content_id: 'plan-pro' }] }, { event_id: 'evt-1' }]);
    expect(adsLayer()).toContainEqual(['event', 'conversion', { send_to: 'AW-9/abc', transaction_id: 'evt-1', value: 9, currency: 'EUR' }]);
    const srcs = [...document.head.querySelectorAll('script')].map((s) => s.src);
    expect(srcs).toEqual([META_PIXEL_SRC, `${TIKTOK_PIXEL_SRC}?sdkid=CODE1&lib=ttq`, `https://www.googletagmanager.com/gtag/js?id=AW-9&l=${GOOGLE_ADS_LAYER}`]);
  });

  it('loads nothing and grants nothing before ads consent, and fires the waiting conversion at the grant', () => {
    const { consent, p } = pixels(false);
    p.conversion({ eventId: 'evt-2', name: 'Lead' });
    consent.set({ ads: 'denied' });
    expect(document.head.querySelectorAll('script')).toHaveLength(0);
    expect(host.fbq).toBeUndefined();
    expect(host.ttq).toBeUndefined();
    expect(host[GOOGLE_ADS_LAYER]).toBeUndefined();
    consent.set({ ads: 'granted' });
    expect(metaQueue()).toContainEqual(['trackSingle', '111', 'Lead', {}, { eventID: 'evt-2' }]);
  });

  it('sets each pixel from the consent store: the Google default, the Meta and TikTok grant', () => {
    const { p } = pixels(true);
    p.conversion({ eventId: 'evt-4', name: 'Lead' });
    expect(adsLayer()).toContainEqual(['consent', 'default', { analytics_storage: 'denied', ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' }]);
    expect(metaQueue().findIndex((c) => c[0] === 'consent' && c[1] === 'grant')).toBeLessThan(metaQueue().findIndex((c) => c[0] === 'init'));
    expect(host.ttq as unknown[][]).toContainEqual(['grantConsent']);
  });

  it('sends a revoke to every loaded pixel and holds the next conversion until a new grant', () => {
    const { consent, p } = pixels(true);
    p.conversion({ eventId: 'evt-5', name: 'Lead' });
    consent.set({ ads: 'denied' });
    expect(metaQueue()).toContainEqual(['consent', 'revoke']);
    expect(host.ttq as unknown[][]).toContainEqual(['revokeConsent']);
    expect(adsLayer()).toContainEqual(['consent', 'update', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }]);
    p.conversion({ eventId: 'evt-6', name: 'Lead' });
    expect(metaQueue()).not.toContainEqual(['trackSingle', '111', 'Lead', {}, { eventID: 'evt-6' }]);
    consent.set({ ads: 'granted' });
    expect(metaQueue().filter((c) => c[0] === 'consent').map((c) => c[1])).toEqual(['grant', 'revoke', 'grant']);
    expect(metaQueue()).toContainEqual(['trackSingle', '111', 'Lead', {}, { eventID: 'evt-6' }]);
  });

  it('fires an event id once across pages of one session', () => {
    pixels(true).p.conversion({ eventId: 'evt-3', name: 'Lead' });
    const before = metaQueue().length;
    const again = pixels(true).p;
    again.conversion({ eventId: 'evt-3', name: 'Lead' });
    expect(metaQueue()).toHaveLength(before);
    expect(again.fired()).toEqual(['evt-3']);
  });

  it('gives a new uuid as event id', () => {
    expect(newEventId()).toMatch(/^[0-9a-f-]{36}$/);
    expect(newEventId()).not.toBe(newEventId());
  });
});
