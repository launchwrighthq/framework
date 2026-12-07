// whenAnalyticsReady in jsdom: the test writes the `_ga` cookie that gtag.js would write.
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createConsentStore, initAnalytics, READY_TIMEOUT_MS, resetAnalytics, whenAnalyticsReady } from '../../../../src/browser/index.mts';
import { clockTimers } from '../../../support/clock-timers.mts';

type Host = { dataLayer?: unknown[]; gtag?: unknown };
const host = globalThis as unknown as Host;

let clock: FakeClock;
beforeEach(() => {
  clock = fakeClock();
});
afterEach(() => {
  resetAnalytics();
  delete host.dataLayer;
  delete host.gtag;
  document.head.replaceChildren();
  document.cookie = '_ga=; Path=/; Max-Age=0';
});

const start = (transport: 'gtag' | 'server' = 'gtag'): void =>
  initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null }), transport, timers: clockTimers(clock), beacon: () => true });

describe('whenAnalyticsReady', () => {
  it('resolves with the client id once the tag writes the _ga cookie', async () => {
    start();
    const ready = whenAnalyticsReady();
    await clock.advance(1_000);
    document.cookie = '_ga=GA1.1.111.222; Path=/';
    await clock.advance(1_000);
    await expect(ready).resolves.toBe('111.222');
  });

  it('resolves with an empty id when no cookie comes in time', async () => {
    start();
    let id: string | undefined;
    void whenAnalyticsReady().then((v) => (id = v));
    await clock.advance(READY_TIMEOUT_MS - 1_000);
    expect(id).toBeUndefined();
    await clock.advance(1_000);
    expect(id).toBe('');
  });

  it('resolves with an empty id at once for the server transport', async () => {
    start('server');
    await expect(whenAnalyticsReady()).resolves.toBe('');
  });
});
