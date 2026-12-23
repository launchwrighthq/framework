import { describe, expect, it } from 'vitest';
import { browserIdsOf, firePixels, pageTags, postBrowserIds, type TiktokInstance } from '../../../../src/client/services/pixels.mts';
import type { PartnersFetch, PendingPixelsAnswer } from '../../../../src/client/services/queries.mts';

/** A tag that records each call as its argument list. */
function recorder(): { calls: unknown[][]; tag: (...args: unknown[]) => void } {
  const calls: unknown[][] = [];
  return { calls, tag: (...args: unknown[]) => void calls.push(args) };
}

describe('firePixels', () => {
  it('sets up a Meta pixel once and fires each event on that pixel alone', () => {
    const fbq = recorder();
    const meta: PendingPixelsAnswer['pixels'][number] = { integrationId: 'i1', type: 'meta', ids: { pixelId: '111' }, pageview: 'PageView', events: [{ eventId: 'f1', name: 'Purchase', value: 9.99, currency: 'USD', contentIds: ['p1'] }] };
    firePixels({ pixels: [meta] }, { fbq: fbq.tag });
    firePixels({ pixels: [{ ...meta, events: [] }] }, { fbq: fbq.tag });
    expect(fbq.calls).toEqual([
      ['set', 'autoConfig', false, '111'],
      ['init', '111'],
      ['trackSingle', '111', 'PageView'],
      ['trackSingle', '111', 'Purchase', { value: 9.99, currency: 'USD', content_ids: ['p1'] }, { eventID: 'f1' }],
    ]);
  });

  it('fires the TikTok page call once and each event with its event id', () => {
    const calls: unknown[][] = [];
    const pixel: TiktokInstance = { page: () => void calls.push(['page']), track: (...args) => void calls.push(['track', ...args]) };
    const ttq = { instance: (code: string) => (calls.push(['instance', code]), pixel) };
    const answer: PendingPixelsAnswer = { pixels: [{ integrationId: 'i2', type: 'tiktok', ids: { pixelCode: 'CODE1234567' }, pageview: 'Pageview', events: [{ eventId: 'f2', name: 'CompleteRegistration' }] }] };
    firePixels(answer, { ttq });
    firePixels(answer, { ttq });
    expect(calls.filter((c) => c[0] === 'page')).toHaveLength(1);
    expect(calls.filter((c) => c[0] === 'track')).toEqual([
      ['track', 'CompleteRegistration', {}, { event_id: 'f2' }],
      ['track', 'CompleteRegistration', {}, { event_id: 'f2' }],
    ]);
  });

  it('sends the Ads conversion and the GA4 event to their own ids', () => {
    const gtag = recorder();
    firePixels(
      {
        pixels: [
          {
            integrationId: 'i3',
            type: 'google',
            ids: { tagId: 'AW-1', measurementId: 'G-1' },
            pageview: null,
            events: [{ eventId: 'f3', sendTo: 'AW-1/buy', gaEvent: 'purchase', value: 5, currency: 'EUR' }, { eventId: 'f4', gaEvent: 'sign_up' }],
          },
        ],
      },
      { gtag: gtag.tag },
    );
    expect(gtag.calls).toEqual([
      ['config', 'AW-1', { send_page_view: false }],
      ['config', 'G-1', { send_page_view: false }],
      ['event', 'conversion', { send_to: 'AW-1/buy', transaction_id: 'f3', value: 5, currency: 'EUR' }],
      ['event', 'purchase', { send_to: 'G-1', transaction_id: 'f3', value: 5, currency: 'EUR' }],
      ['event', 'sign_up', { send_to: 'G-1' }],
    ]);
  });
});

describe('pageTags', () => {
  it('takes only the tags that the page holds', () => {
    const fbq = recorder().tag;
    expect(pageTags({ fbq, ttq: [], gtag: 'not a tag' })).toEqual({ fbq });
  });
});

describe('browserIdsOf', () => {
  it('reads the cookies of the vendor tags and the click ids of the address', () => {
    const cookie = '_fbp=fb.1.1765.42; _ttp=tt-cookie; _ga=GA1.1.123456.1765000000; other=1';
    expect(browserIdsOf({ cookie, search: '?gclid=g-1&ttclid=t-1&fbclid=click', now: 1_765_706_400_000 })).toEqual({
      fbp: 'fb.1.1765.42',
      fbc: 'fb.1.1765706400000.click',
      ttp: 'tt-cookie',
      ttclid: 't-1',
      gclid: 'g-1',
      ga_client_id: '123456.1765000000',
    });
  });

  it('keeps the click cookie of Meta when the address has no click', () => {
    expect(browserIdsOf({ cookie: '_fbc=fb.1.1.old', search: '', now: 1 })).toEqual({ fbc: 'fb.1.1.old' });
  });
});

describe('postBrowserIds', () => {
  it('posts the ids with the CSRF token and sends nothing without an id', async () => {
    const sent: Array<[string, unknown]> = [];
    const fetch: PartnersFetch = (url, init) => {
      sent.push([url, init]);
      return Promise.resolve(Response.json({ stored: true }));
    };
    const opts = { baseUrl: 'https://api.example', fetch, csrf: () => 'token-1' };
    expect(await postBrowserIds({}, opts)).toBe(false);
    expect(await postBrowserIds({ fbp: 'fb.1.1.1' }, opts)).toBe(true);
    expect(sent).toEqual([['https://api.example/v1/partners/pixels/ids', expect.objectContaining({ method: 'POST', credentials: 'include', body: '{"fbp":"fb.1.1.1"}', headers: expect.objectContaining({ 'x-csrf-token': 'token-1' }) })]]);
  });
});
