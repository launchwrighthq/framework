// Page views of a client router in jsdom: the test moves the address with the History API, as a
// router does, and drives the settle wait with a fake clock.
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createConsentStore, initAnalytics, NAVIGATION_SETTLE_MS, resetAnalytics, watchPageViews } from '../../../../src/browser/index.mts';
import { clockTimers } from '../../../support/clock-timers.mts';

type Host = { dataLayer?: unknown[]; gtag?: unknown };
const host = globalThis as unknown as Host;

const views = (): Record<string, unknown>[] =>
  (host.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>)).filter((c) => c[0] === 'event' && c[1] === 'page_view').map((c) => c[2] as Record<string, unknown>);

let clock: FakeClock;
beforeEach(() => {
  clock = fakeClock();
  history.replaceState(null, '', '/home?token=abc');
  document.title = 'Home';
  initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), timers: clockTimers(clock) });
});
afterEach(() => {
  resetAnalytics();
  delete host.dataLayer;
  delete host.gtag;
  document.head.replaceChildren();
});

describe('watchPageViews', () => {
  it('sends the first screen at once with the redacted address and the title', () => {
    watchPageViews();
    watchPageViews();
    expect(views()).toEqual([{ page_path: '/home?token=redacted', page_location: 'http://localhost:3000/home?token=redacted', page_title: 'Home', send_to: 'G-TEST1' }]);
  });

  it('sends one view per navigation after the router writes the title', async () => {
    watchPageViews();
    history.pushState(null, '', '/shows/7');
    document.title = 'Show 7';
    await clock.advance(NAVIGATION_SETTLE_MS);
    expect(views().map((v) => [v.page_path, v.page_title])).toEqual([
      ['/home?token=redacted', 'Home'],
      ['/shows/7', 'Show 7'],
    ]);
  });

  it('never sends the same address twice in a row', async () => {
    watchPageViews();
    history.pushState(null, '', '/shows/7');
    await clock.advance(NAVIGATION_SETTLE_MS);
    history.replaceState(null, '', '/shows/7#episode');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await clock.advance(NAVIGATION_SETTLE_MS);
    expect(views().map((v) => v.page_path)).toEqual(['/home?token=redacted', '/shows/7']);
  });
});
