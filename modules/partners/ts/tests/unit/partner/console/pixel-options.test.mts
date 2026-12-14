// The browser copy of the pixel options against the server: the vendor events of each driver and
// the default event map of each pixel type. A drift fails here before a person sees a refusal.
import { describe, expect, it } from 'vitest';
import type { PixelDriver } from '../../../../src/drivers/pixel/contract.mts';
import { GA4_EVENTS as SERVER_GA4 } from '../../../../src/drivers/pixel/ga4-measurement.mts';
import { META_EVENTS as SERVER_META } from '../../../../src/drivers/pixel/meta-capi.mts';
import { TIKTOK_EVENTS as SERVER_TIKTOK } from '../../../../src/drivers/pixel/tiktok-events.mts';
import { defaultRows } from '../../../../src/services/event-map.mts';
import { PAYMENT_KINDS as SERVER_PAYMENT_KINDS, pixelTypes } from '../../../../src/services/pixels.mts';
import { GA4_EVENTS, mapRows, META_EVENTS, PAYMENT_KINDS, PIXEL_KINDS, TIKTOK_EVENTS } from '../../../../src/partner/console/pixel-options.mts';

/** The fact kinds of the framework that a map row may name; the goals are 1 and 2. */
const KINDS = ['link.clicked', 'bot.started', 'user.registered', 'user.returning', 'content.started_first', 'content.completed', 'checkout.started', 'user.paid_first', 'user.paid', 'goal.1'];
const GOALS = [1, 2];

const driver = {} as PixelDriver;
const types = pixelTypes({ meta: driver, tiktok: driver, googleAds: driver, ga4: driver });

describe('pixel options', () => {
  it('lists the vendor events that each driver takes', () => {
    expect([META_EVENTS, TIKTOK_EVENTS, GA4_EVENTS]).toEqual([SERVER_META, SERVER_TIKTOK, SERVER_GA4]);
    expect(PAYMENT_KINDS).toEqual(SERVER_PAYMENT_KINDS);
  });

  it.each(PIXEL_KINDS)('gives the default map of the server for %s', (type) => {
    const server = defaultRows(types[type].rows, KINDS.filter((k) => !k.startsWith('goal.')), GOALS);
    expect(mapRows(type, KINDS, GOALS, null)).toEqual(server);
  });

  it('keeps a stored row and fills a new goal with its default', () => {
    const stored = [{ key: 'user.registered', on: false, fbEvent: 'Lead' }];
    const rows = mapRows('meta', ['user.registered'], [3], stored);
    expect(rows).toEqual([{ key: 'pageview', on: true, fbEvent: 'PageView' }, stored[0], { key: 'goal.3', on: false, fbEvent: 'Lead' }]);
  });
});
