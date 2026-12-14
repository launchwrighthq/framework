import { describe, expect, it } from 'vitest';
import { firePixels, pageTags, type TiktokInstance } from '../../../../src/client/services/pixels.mts';
import type { PendingPixelsAnswer } from '../../../../src/client/services/queries.mts';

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
